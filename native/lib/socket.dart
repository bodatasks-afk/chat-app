import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

class SocketService {
  WebSocketChannel? _channel;
  String? _base;
  String? _token;
  Timer? _ping;
  Timer? _retry;
  int _attempt = 0;
  bool _closed = false;

  final StreamController<Map<String, dynamic>> _events =
      StreamController<Map<String, dynamic>>.broadcast();

  Stream<Map<String, dynamic>> get events => _events.stream;

  bool get connected => _channel != null;

  void connect(String base, String token) {
    _base = base;
    _token = token;
    _closed = false;
    _attempt = 0;
    _open();
  }

  void _open() {
    final base = _base;
    final token = _token;
    if (_closed || base == null || token == null) return;
    final wsBase = base.replaceFirst(RegExp(r'^http'), 'ws');
    final uri = Uri.parse('$wsBase/ws?token=${Uri.encodeComponent(token)}');
    try {
      final ch = WebSocketChannel.connect(uri);
      _channel = ch;
      ch.stream.listen(
        (raw) {
          try {
            final decoded = jsonDecode(raw as String);
            if (decoded is Map<String, dynamic>) _events.add(decoded);
          } catch (_) {}
        },
        onDone: _scheduleReconnect,
        onError: (_) => _scheduleReconnect(),
        cancelOnError: true,
      );
      _ping?.cancel();
      _ping = Timer.periodic(const Duration(seconds: 25), (_) {
        try {
          ch.sink.add(jsonEncode({'type': 'ping'}));
        } catch (_) {}
      });
    } catch (_) {
      _scheduleReconnect();
    }
  }

  void _scheduleReconnect() {
    _ping?.cancel();
    _channel = null;
    if (_closed) return;
    _attempt = _attempt >= 6 ? 6 : _attempt + 1;
    final ms = (500 * (1 << (_attempt - 1))).clamp(500, 15000);
    _retry?.cancel();
    _retry = Timer(Duration(milliseconds: ms), _open);
  }

  void send(Map<String, dynamic> payload) {
    try {
      _channel?.sink.add(jsonEncode(payload));
    } catch (_) {}
  }

  void typing(int chatId, bool isTyping) {
    send({'type': 'typing', 'chatId': chatId, 'typing': isTyping});
  }

  void close() {
    _closed = true;
    _ping?.cancel();
    _retry?.cancel();
    try {
      _channel?.sink.close();
    } catch (_) {}
    _channel = null;
  }
}
