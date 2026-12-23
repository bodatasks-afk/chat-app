import 'dart:async';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'demo.dart';
import 'theme.dart';
import 'models.dart';
import 'push.dart';
import 'socket.dart';

class AppState extends ChangeNotifier {
  final Api api = Api();
  final SocketService socket = SocketService();
  final FlutterSecureStorage _storage = FlutterSecureStorage();

  bool ready = false;
  bool darkMode = true;
  Color brand = kBrandFallback;
  bool busy = false;
  String? error;
  String appName = 'محادثات';
  String? appIcon;

  AppUser? user;
  List<Chat> chats = [];
  bool loadingChats = false;

  Chat? activeChat;
  List<Message> messages = [];
  bool loadingMessages = false;
  bool loadingOlder = false;

  Message? replyTo;

  final Map<int, Map<String, dynamic>> games = <int, Map<String, dynamic>>{};

  final StreamController<Message> _incoming = StreamController<Message>.broadcast();
  Stream<Message> get incoming => _incoming.stream;

  Set<int> online = <int>{};
  Map<int, String> typing = <int, String>{};

  StreamSubscription<Map<String, dynamic>>? _sub;

  Future<void> init() async {
    if (kDemo) {
      appName = 'محادثات';
      ready = true;
      final q = Uri.base.queryParameters;
      final screen = q['screen'] ?? '';
      if (q['theme'] == 'light') darkMode = false;
      if (screen == 'create') demoInitialTab = 1;
      if (screen == 'groups') demoInitialTab = 2;
      if (screen == 'settings') demoInitialTab = 3;
      applyPalette(darkMode ? AppPalette.dark(brand) : AppPalette.light(brand));
      if (screen != 'login') {
        user = demoMe();
        chats = demoChats();
        if (screen == 'chat') {
          activeChat = demoChat();
          messages = demoMessages();
          typing[10] = 'سارة';
        }
      }
      notifyListeners();
      return;
    }
    try {
      final cfg = await api.config();
      final name = (cfg['appName'] ?? '').toString().trim();
      if (name.isNotEmpty) appName = name;
      final b = _parseColor((cfg['brand'] ?? '').toString());
      if (b != null) brand = b;
      final icon = (cfg['icon'] ?? '').toString().trim();
      if (icon.isNotEmpty) appIcon = icon;
    } catch (_) {}

    final token = await _storage.read(key: 'token');
    if (token != null && token.isNotEmpty) {
      api.token = token;
      try {
        final me = await api.me();
        final u = me['user'];
        if (u is Map) user = AppUser.fromJson(Map<String, dynamic>.from(u));
        _listen();
        await loadChats();
        unawaited(initPush(api));
      } catch (_) {
        api.token = null;
        await _storage.delete(key: 'token');
      }
    }
    final savedTheme = await _storage.read(key: 'theme');
    if (savedTheme == 'light') darkMode = false;
    applyPalette(darkMode ? AppPalette.dark(brand) : AppPalette.light(brand));
    ready = true;
    notifyListeners();
  }

  static Color? _parseColor(String v) {
    final s = v.trim().replaceFirst('#', '');
    if (s.length != 6) return null;
    final n = int.tryParse(s, radix: 16);
    if (n == null) return null;
    return Color(0xFF000000 | n);
  }

  Future<void> setDarkMode(bool dark) async {
    darkMode = dark;
    applyPalette(dark ? AppPalette.dark(brand) : AppPalette.light(brand));
    await _storage.write(key: 'theme', value: dark ? 'dark' : 'light');
    notifyListeners();
  }

  void _listen() {
    _sub?.cancel();
    _sub = socket.events.listen(_onEvent);
    final token = api.token;
    if (token != null) socket.connect(api.base, token);
  }

  Future<void> login(String username, String password) async {
    busy = true;
    error = null;
    notifyListeners();
    try {
      final res = await api.login(username.trim(), password);
      final token = (res['token'] ?? '').toString();
      final u = res['user'];
      if (token.isEmpty || u is! Map) throw ApiError(400, 'رد غير متوقع من السيرفر');
      api.token = token;
      await _storage.write(key: 'token', value: token);
      user = AppUser.fromJson(Map<String, dynamic>.from(u));
      _listen();
      await loadChats();
      unawaited(initPush(api));
    } catch (e) {
      error = e.toString();
      rethrow;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<void> register({
    required String username,
    required String password,
    String name = '',
    String email = '',
  }) async {
    busy = true;
    error = null;
    notifyListeners();
    try {
      final res = await api.register(
        username: username,
        password: password,
        name: name,
        email: email,
      );
      final token = (res['token'] ?? '').toString();
      final u = res['user'];
      if (token.isEmpty || u is! Map) throw ApiError(400, 'رد غير متوقع من السيرفر');
      api.token = token;
      await _storage.write(key: 'token', value: token);
      user = AppUser.fromJson(Map<String, dynamic>.from(u));
      _listen();
      await loadChats();
      unawaited(initPush(api));
    } catch (e) {
      error = e.toString();
      rethrow;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<void> logout() async {
    await api.logout();
    socket.close();
    await _storage.delete(key: 'token');
    api.token = null;
    user = null;
    chats = [];
    messages = [];
    activeChat = null;
    notifyListeners();
  }

  Future<void> loadChats() async {
    loadingChats = true;
    notifyListeners();
    try {
      final list = await api.chats();
      chats = list;
      error = null;
    } catch (e) {
      error = e.toString();
    } finally {
      loadingChats = false;
      notifyListeners();
    }
  }

  Future<void> openChat(Chat chat) async {
    if (kDemo) {
      activeChat = chat;
      typing.remove(chat.id);
      notifyListeners();
      return;
    }
    activeChat = chat;
    messages = [];
    loadingMessages = true;
    typing.remove(chat.id);
    notifyListeners();
    try {
      final list = await api.messages(chat.id, limit: 40);
      messages = list;
      _setUnread(chat.id, 0);
      unawaited(api.markRead(chat.id));
    } catch (e) {
      error = e.toString();
    } finally {
      loadingMessages = false;
      notifyListeners();
    }
  }

  Future<void> loadOlder() async {
    final chat = activeChat;
    if (chat == null || loadingOlder || messages.isEmpty) return;
    loadingOlder = true;
    notifyListeners();
    try {
      final older = await api.messages(chat.id, before: messages.first.id, limit: 40);
      if (older.isNotEmpty) messages = [...older, ...messages];
    } catch (_) {
    } finally {
      loadingOlder = false;
      notifyListeners();
    }
  }

  void closeChat() {
    activeChat = null;
    messages = [];
    notifyListeners();
  }

  void setReply(Message? m) {
    replyTo = m;
    notifyListeners();
  }

  String _newClientId() =>
      'n-${DateTime.now().microsecondsSinceEpoch}-${Random().nextInt(1 << 32).toRadixString(36)}';

  /// يدمج الرسالة المحفوظة مع نسختها المتفائلة بدون أي تكرار،
  /// مهما وصل ترتيب الرد: من الـHTTP أو من الـsocket.
  void _reconcile(int tempId, Message saved) {
    final next = messages.where((m) => m.id != tempId).toList();
    final existing = next.indexWhere(
        (m) => m.id == saved.id || (saved.clientId != null && m.clientId == saved.clientId));
    if (existing >= 0) {
      next[existing] = saved;
    } else {
      next.add(saved);
    }
    messages = next;
  }

  Future<void> sendText(String text) async {
    final chat = activeChat;
    final body = text.trim();
    if (chat == null || body.isEmpty) return;
    final replyId = replyTo?.id;
    final tempId = -DateTime.now().millisecondsSinceEpoch;
    final clientId = _newClientId();
    final me = user;
    final optimistic = Message(
      id: tempId,
      clientId: clientId,
      chatId: chat.id,
      type: 'text',
      body: body,
      sender: me ?? AppUser(id: 0, username: '', name: ''),
      createdAt: DateTime.now().millisecondsSinceEpoch,
      pending: true,
    );
    messages = [...messages, optimistic];
    notifyListeners();
    try {
      final saved = await api.send(chat.id, body: body, replyTo: replyId, clientId: clientId);
      _reconcile(tempId, saved);
      _touchChat(chat.id, saved);
      replyTo = null;
    } catch (e) {
      messages = messages.where((m) => m.id != tempId).toList();
      error = e.toString();
    } finally {
      notifyListeners();
    }
  }

  Future<Map<String, dynamic>> loadGame(int id) async {
    final d = await api.get('/api/games/$id');
    final g = Map<String, dynamic>.from(d['game'] as Map);
    games[id] = g;
    notifyListeners();
    return g;
  }

  Future<Map<String, dynamic>> joinGame(int id) async {
    final d = await api.post('/api/games/$id/join');
    final g = Map<String, dynamic>.from(d['game'] as Map);
    games[id] = g;
    notifyListeners();
    return g;
  }

  Future<Map<String, dynamic>> gameMove(int id, Map<String, dynamic> body) async {
    final d = await api.post('/api/games/$id/move', body);
    final g = Map<String, dynamic>.from(d['game'] as Map);
    games[id] = g;
    notifyListeners();
    return g;
  }

  Future<Map<String, dynamic>> startGame(String kind) async {
    final chat = activeChat;
    if (chat == null) throw Exception('مفيش محادثة');
    final d = await api.post('/api/chats/${chat.id}/games', {'kind': kind});
    final g = Map<String, dynamic>.from(d['game'] as Map);
    games[(g['id'] as num).toInt()] = g;
    notifyListeners();
    return g;
  }

  Future<void> sendMedia({
    required String type,
    required String fileUrl,
    required String fileName,
  }) async {
    final chat = activeChat;
    if (chat == null) return;
    final me = user;
    final tempId = -DateTime.now().millisecondsSinceEpoch;
    final clientId = _newClientId();
    final optimistic = Message(
      id: tempId,
      clientId: clientId,
      chatId: chat.id,
      type: type,
      body: '',
      sender: me ?? AppUser(id: 0, username: '', name: ''),
      createdAt: DateTime.now().millisecondsSinceEpoch,
      file: MessageFile(url: fileUrl, name: fileName),
      pending: true,
    );
    final replyId = replyTo?.id;
    messages = [...messages, optimistic];
    notifyListeners();
    try {
      final saved = await api.send(
        chat.id,
        type: type,
        fileUrl: fileUrl,
        fileName: fileName,
        replyTo: replyId,
        clientId: clientId,
      );
      _reconcile(tempId, saved);
      _touchChat(chat.id, saved);
      replyTo = null;
    } catch (e) {
      messages = messages.where((m) => m.id != tempId).toList();
      error = e.toString();
      rethrow;
    } finally {
      notifyListeners();
    }
  }

  /// يستبدل رسالة في القائمة بنسختها الجديدة (بعد تعديل/رياكشن/حذف/تثبيت).
  void _replaceMessage(Message msg) {
    final idx = messages.indexWhere((m) => m.id == msg.id);
    if (idx < 0) return;
    messages = [...messages]..[idx] = msg;
    notifyListeners();
  }

  Future<void> react(int messageId, String emoji) async {
    _replaceMessage(await api.reactMessage(messageId, emoji));
  }

  Future<void> editMessage(int messageId, String body) async {
    _replaceMessage(await api.editMessage(messageId, body));
  }

  Future<void> pinMessage(int messageId, bool pinned) async {
    _replaceMessage(await api.pinMessage(messageId, pinned));
  }

  Future<void> deleteMessage(int messageId) async {
    _replaceMessage(await api.deleteMessage(messageId));
  }

  Future<int> forwardMessage(int messageId, List<int> chatIds) =>
      api.forwardMessage(messageId, chatIds);

  Future<void> archiveChat(int chatId, bool archived) async {
    await api.archiveChat(chatId, archived);
    await loadChats();
  }

  Future<void> muteChat(int chatId, bool muted) async {
    await api.post('/api/chats/$chatId/notify', {'level': muted ? 'none' : 'all'});
    await loadChats();
  }

  Future<void> favoriteChat(int chatId, bool fav) async {
    await api.favoriteChat(chatId, fav);
    await loadChats();
  }

  void refresh() => notifyListeners();

  void sendTyping(bool isTyping) {
    final chat = activeChat;
    if (chat == null) return;
    socket.typing(chat.id, isTyping);
  }

  void _touchChat(int chatId, Message msg) {
    final idx = chats.indexWhere((c) => c.id == chatId);
    if (idx < 0) {
      loadChats();
      return;
    }
    final c = chats[idx];
    chats = [...chats];
    chats[idx] = Chat(
      id: c.id,
      type: c.type,
      title: c.title,
      avatar: c.avatar,
      unread: 0,
      updatedAt: msg.createdAt,
      muted: c.muted,
      favorite: c.favorite,
      archived: c.archived,
      lastMessage: msg,
      other: c.other,
      members: c.members,
    );
    chats.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
  }

  void _setUnread(int chatId, int value) {
    final idx = chats.indexWhere((c) => c.id == chatId);
    if (idx < 0) return;
    final c = chats[idx];
    chats = [...chats];
    chats[idx] = Chat(
      id: c.id,
      type: c.type,
      title: c.title,
      avatar: c.avatar,
      unread: value,
      updatedAt: c.updatedAt,
      muted: c.muted,
      favorite: c.favorite,
      archived: c.archived,
      lastMessage: c.lastMessage,
      other: c.other,
      members: c.members,
    );
  }

  void _onEvent(Map<String, dynamic> e) {
    final type = (e['type'] ?? '').toString();
    switch (type) {
      case 'hello':
      case 'presence':
        final list = (e['online'] as List?) ?? [];
        online = list.map((x) => (x as num).toInt()).toSet();
        notifyListeners();
        break;
      case 'message':
        _onMessage(e);
        break;
      case 'message-update':
        final m = e['message'];
        if (m is Map) {
          final msg = Message.fromJson(Map<String, dynamic>.from(m));
          final idx = messages.indexWhere((x) => x.id == msg.id);
          if (idx >= 0) {
            messages = [...messages]..[idx] = msg;
          }
          if (activeChat?.id == msg.chatId) _touchChat(msg.chatId, msg);
          notifyListeners();
        }
        break;
      case 'game':
        final g = e['game'];
        if (g is Map) {
          final gm = Map<String, dynamic>.from(g);
          final id = (gm['id'] as num?)?.toInt();
          if (id != null) {
            games[id] = gm;
            notifyListeners();
          }
        }
        break;
      case 'chat-new':
      case 'chat-update':
      case 'chat-removed':
        loadChats();
        break;
      case 'typing':
        final chatId = (e['chatId'] as num?)?.toInt();
        final uid = (e['userId'] as num?)?.toInt();
        if (chatId == null || uid == null) break;
        if (e['typing'] == true) {
          typing[chatId] = (e['name'] ?? '').toString();
        } else {
          typing.remove(chatId);
        }
        notifyListeners();
        break;
      case 'receipt':
        final m = e['message'];
        if (m is Map) {
          final msg = Message.fromJson(Map<String, dynamic>.from(m));
          final idx = messages.indexWhere((x) => x.id == msg.id);
          if (idx >= 0) {
            messages = [...messages]..[idx] = msg;
            notifyListeners();
          }
        }
        break;
    }
  }

  void _onMessage(Map<String, dynamic> e) {
    final m = e['message'];
    if (m is! Map) return;
    final msg = Message.fromJson(Map<String, dynamic>.from(m));
    final mine = user != null && msg.sender.id == user!.id;
    if (activeChat != null && activeChat!.id == msg.chatId) {
      final pendingIdx = msg.clientId == null
          ? -1
          : messages.indexWhere((x) => x.pending && x.clientId == msg.clientId);
      if (pendingIdx >= 0) {
        messages = [...messages]..[pendingIdx] = msg;
      } else if (!messages.any((x) => x.id == msg.id)) {
        messages = [...messages, msg];
      }
      typing.remove(msg.chatId);
      if (!mine) unawaited(api.markRead(msg.chatId));
    } else if (!mine) {
      _incoming.add(msg);
      final idx = chats.indexWhere((c) => c.id == msg.chatId);
      if (idx >= 0) {
        final c = chats[idx];
        chats = [...chats];
        chats[idx] = Chat(
          id: c.id,
          type: c.type,
          title: c.title,
          avatar: c.avatar,
          unread: c.unread + 1,
          updatedAt: msg.createdAt,
          muted: c.muted,
      favorite: c.favorite,
      archived: c.archived,
          lastMessage: msg,
          other: c.other,
          members: c.members,
        );
        chats.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
      } else {
        loadChats();
      }
    }
    _touchChat(msg.chatId, msg);
    notifyListeners();
  }

  @override
  void dispose() {
    _incoming.close();
    _sub?.cancel();
    socket.close();
    super.dispose();
  }
}
