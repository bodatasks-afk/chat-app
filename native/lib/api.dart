import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'models.dart';

class ApiError implements Exception {
  final int status;
  final String message;
  ApiError(this.status, this.message);
  @override
  String toString() => message;
}

class Api {
  static String defaultBase = 'https://chat-app-bp6i.onrender.com';

  String base = defaultBase;
  String? token;

  Map<String, String> get headers => {
        'Content-Type': 'application/json; charset=utf-8',
        if (token != null && token!.isNotEmpty) 'Authorization': 'Bearer $token',
      };

  Uri _uri(String path, [Map<String, String>? query]) {
    final u = Uri.parse(base + path);
    if (query == null || query.isEmpty) return u;
    return u.replace(queryParameters: {...u.queryParameters, ...query});
  }

  Map<String, dynamic> _decode(http.Response r) {
    Map<String, dynamic> data = {};
    if (r.body.isNotEmpty) {
      try {
        final d = jsonDecode(r.body);
        if (d is Map<String, dynamic>) data = d;
      } catch (_) {}
    }
    if (r.statusCode >= 400) {
      throw ApiError(r.statusCode, (data['error'] ?? 'حصلت مشكلة، جرب تاني').toString());
    }
    return data;
  }

  Future<Map<String, dynamic>> get(String path, {Map<String, String>? query}) async {
    final r = await http.get(_uri(path, query), headers: headers).timeout(Duration(seconds: 30));
    return _decode(r);
  }

  Future<Map<String, dynamic>> post(String path, [Object? body]) async {
    final r = await http
        .post(_uri(path), headers: headers, body: jsonEncode(body ?? <String, dynamic>{}))
        .timeout(Duration(seconds: 30));
    return _decode(r);
  }

  Future<Message> _msgFrom(Map<String, dynamic> d) =>
      Message.fromJson(Map<String, dynamic>.from(d['message'] as Map));

  Future<Message> reactMessage(int id, String emoji) async =>
      _msgFrom(await post('/api/messages/$id/react', {'emoji': emoji}));

  Future<Message> editMessage(int id, String body) async =>
      _msgFrom(await post('/api/messages/$id/edit', {'body': body}));

  Future<Message> pinMessage(int id, bool pinned) async =>
      _msgFrom(await post('/api/messages/$id/pin', {'pinned': pinned}));

  Future<Message> deleteMessage(int id) async =>
      _msgFrom(await post('/api/messages/$id/delete', {}));

  Future<int> forwardMessage(int id, List<int> chatIds) async {
    final d = await post('/api/messages/$id/forward', {'chatIds': chatIds});
    return (d['forwarded'] as num?)?.toInt() ?? 0;
  }

  Future<void> archiveChat(int id, bool archived) =>
      post('/api/chats/$id/archive', {'archived': archived});

  Future<void> favoriteChat(int id, bool fav) =>
      post('/api/chats/$id/favorite', {'favorite': fav});

  Future<Map<String, dynamic>> config() => get('/api/config');

  Future<Map<String, dynamic>> login(String username, String password) =>
      post('/api/login', {'username': username, 'password': password});

  Future<Map<String, dynamic>> register({
    required String username,
    required String password,
    String name = '',
    String email = '',
  }) =>
      post('/api/register', {
        'username': username,
        'password': password,
        'name': name,
        'email': email,
      });

  Future<Map<String, dynamic>> me() => get('/api/me');

  Future<void> logout() async {
    try {
      await post('/api/logout');
    } catch (_) {}
  }

  Future<List<Chat>> chats() async {
    final d = await get('/api/chats');
    final list = (d['chats'] as List?) ?? [];
    return list
        .whereType<Map>()
        .map((e) => Chat.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<List<Message>> messages(int chatId, {int? before, int limit = 40}) async {
    final q = <String, String>{'limit': '$limit'};
    if (before != null && before > 0) q['before'] = '$before';
    final d = await get('/api/chats/$chatId/messages', query: q);
    final list = (d['messages'] as List?) ?? [];
    return list
        .whereType<Map>()
        .map((e) => Message.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  Future<Message> send(
    int chatId, {
    String type = 'text',
    String body = '',
    String? fileUrl,
    String? fileName,
    int? replyTo,
    String? clientId,
  }) async {
    final d = await post('/api/chats/$chatId/messages', {
      'type': type,
      'body': body,
      if (clientId != null) 'clientId': clientId,
      if (fileUrl != null) 'fileUrl': fileUrl,
      if (fileName != null) 'fileName': fileName,
      if (replyTo != null) 'replyTo': replyTo,
    });
    final m = d['message'];
    if (m is Map) return Message.fromJson(Map<String, dynamic>.from(m));
    return Message(
      id: DateTime.now().millisecondsSinceEpoch,
      chatId: chatId,
      type: type,
      body: body,
      sender: AppUser(id: 0, username: '', name: ''),
      createdAt: DateTime.now().millisecondsSinceEpoch,
    );
  }

  Future<void> markRead(int chatId) async {
    try {
      await post('/api/chats/$chatId/read');
    } catch (_) {}
  }

  Future<Map<String, dynamic>> upload(String filePath, String filename) async {
    final req = http.MultipartRequest('POST', _uri('/api/upload'));
    if (token != null && token!.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $token';
    }
    req.files.add(await http.MultipartFile.fromPath('file', filePath, filename: filename));
    final streamed = await req.send().timeout(Duration(minutes: 3));
    final res = await http.Response.fromStream(streamed);
    return _decode(res);
  }

  Future<Map<String, dynamic>> uploadBytes(Uint8List bytes, String filename) async {
    final req = http.MultipartRequest('POST', _uri('/api/upload'));
    if (token != null && token!.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $token';
    }
    req.files.add(http.MultipartFile.fromBytes('file', bytes, filename: filename));
    final streamed = await req.send().timeout(Duration(minutes: 3));
    final res = await http.Response.fromStream(streamed);
    return _decode(res);
  }

  Future<List<AppUser>> users({String q = ''}) async {
    final d = await get('/api/users', query: q.isEmpty ? null : {'q': q});
    final list = (d['users'] as List?) ?? const [];
    return list.whereType<Map>().map((e) => AppUser.fromJson(Map<String, dynamic>.from(e))).toList();
  }

  Future<Chat> createGroup(String title, List<int> memberIds) async {
    final d = await post('/api/chats', {
      'type': 'group',
      'title': title,
      'memberIds': memberIds,
    });
    return Chat.fromJson(Map<String, dynamic>.from(d['chat'] as Map));
  }

  Future<Chat> openDirect(int userId) async {
    final d = await post('/api/chats', {
      'type': 'direct',
      'memberIds': [userId],
    });
    return Chat.fromJson(Map<String, dynamic>.from(d['chat'] as Map));
  }

  Future<AppUser> updateProfile({String? name, String? bio, String? avatar}) async {
    final d = await post('/api/me', {
      if (name != null) 'name': name,
      if (bio != null) 'bio': bio,
      if (avatar != null) 'avatar': avatar,
    });
    return AppUser.fromJson(Map<String, dynamic>.from(d['user'] as Map));
  }

  Future<void> changePassword(String oldPassword, String newPassword) =>
      post('/api/me/password', {'oldPassword': oldPassword, 'newPassword': newPassword});

  String mediaUrl(String path) {
    if (path.startsWith('http')) return path;
    final t = Uri.encodeComponent(token ?? '');
    final sep = path.contains('?') ? '&' : '?';
    return '$base$path${sep}t=$t';
  }
}
