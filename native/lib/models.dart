class AppUser {
  final int id;
  final String username;
  final String name;
  final String? avatar;
  final String? bio;
  final String status;
  final int lastSeen;

  AppUser({
    required this.id,
    required this.username,
    required this.name,
    this.avatar,
    this.bio,
    this.status = 'online',
    this.lastSeen = 0,
  });

  factory AppUser.fromJson(Map<String, dynamic> j) {
    return AppUser(
      id: (j['id'] as num?)?.toInt() ?? 0,
      username: (j['username'] ?? '').toString(),
      name: (j['name'] ?? j['username'] ?? '').toString(),
      avatar: j['avatar'] as String?,
      bio: j['bio'] as String?,
      status: (j['status'] ?? 'online').toString(),
      lastSeen: (j['lastSeen'] as num?)?.toInt() ?? 0,
    );
  }

  String get initial => name.trim().isEmpty ? '?' : name.trim().substring(0, 1);
}

class MessageFile {
  final String url;
  final String? name;
  final int? size;
  final String? mime;

  MessageFile({required this.url, this.name, this.size, this.mime});

  factory MessageFile.fromJson(Map<String, dynamic> j) => MessageFile(
        url: (j['url'] ?? '').toString(),
        name: j['name'] as String?,
        size: (j['size'] as num?)?.toInt(),
        mime: j['mime'] as String?,
      );
}

class Message {
  final int id;
  final int chatId;
  final String type;
  final String body;
  final MessageFile? file;
  final AppUser sender;
  final int createdAt;
  final bool deleted;
  final String? status;
  final int? editedAt;
  final Map<String, dynamic>? reply;
  final bool pending;
  final String? clientId;
  final List<Map<String, dynamic>> reactions;
  final bool pinned;
  final bool forwarded;

  Message({
    required this.id,
    required this.chatId,
    required this.type,
    required this.body,
    required this.sender,
    required this.createdAt,
    this.file,
    this.deleted = false,
    this.status,
    this.editedAt,
    this.reply,
    this.pending = false,
    this.clientId,
    this.reactions = const [],
    this.pinned = false,
    this.forwarded = false,
  });

  factory Message.fromJson(Map<String, dynamic> j) {
    return Message(
      id: (j['id'] as num?)?.toInt() ?? 0,
      chatId: (j['chatId'] as num?)?.toInt() ?? 0,
      type: (j['type'] ?? 'text').toString(),
      body: (j['body'] ?? '').toString(),
      file: j['file'] is Map ? MessageFile.fromJson(Map<String, dynamic>.from(j['file'] as Map)) : null,
      sender: j['sender'] is Map
          ? AppUser.fromJson(Map<String, dynamic>.from(j['sender'] as Map))
          : AppUser(id: 0, username: '', name: 'النظام'),
      createdAt: (j['createdAt'] as num?)?.toInt() ?? 0,
      deleted: j['deleted'] == true,
      status: j['status'] as String?,
      editedAt: (j['editedAt'] as num?)?.toInt(),
      reply: j['reply'] is Map ? Map<String, dynamic>.from(j['reply'] as Map) : null,
      clientId: j['clientId'] as String?,
      reactions: (j['reactions'] as List?)
              ?.map((e) => Map<String, dynamic>.from(e as Map))
              .toList() ??
          const [],
      pinned: j['pinned'] == true,
      forwarded: j['forwarded'] == true,
    );
  }

  String get preview {
    if (deleted) return 'رسالة محذوفة';
    switch (type) {
      case 'image':
        return 'صورة';
      case 'video':
        return 'فيديو';
      case 'audio':
        return 'رسالة صوتية';
      case 'file':
        return file?.name ?? 'ملف';
      case 'game':
        return 'لعبة';
      case 'poll':
        return 'استطلاع';
      default:
        return body;
    }
  }
}

class Chat {
  final int id;
  final String type;
  final String title;
  final String? avatar;
  final int unread;
  final int updatedAt;
  final bool muted;
  final bool favorite;
  final bool archived;
  final Message? lastMessage;
  final AppUser? other;
  final List<AppUser> members;

  Chat({
    required this.id,
    required this.type,
    required this.title,
    this.avatar,
    this.unread = 0,
    this.updatedAt = 0,
    this.muted = false,
    this.favorite = false,
    this.archived = false,
    this.lastMessage,
    this.other,
    this.members = const [],
  });

  bool get isGroup => type != 'direct';

  factory Chat.fromJson(Map<String, dynamic> j) {
    return Chat(
      id: (j['id'] as num?)?.toInt() ?? 0,
      type: (j['type'] ?? 'direct').toString(),
      title: (j['title'] ?? '').toString(),
      avatar: j['avatar'] as String?,
      unread: (j['unread'] as num?)?.toInt() ?? 0,
      updatedAt: (j['updatedAt'] as num?)?.toInt() ?? 0,
      muted: j['muted'] == true,
      favorite: j['favorite'] == true,
      archived: j['archived'] == true,
      lastMessage: j['lastMessage'] is Map ? Message.fromJson(Map<String, dynamic>.from(j['lastMessage'] as Map)) : null,
      other: j['other'] is Map ? AppUser.fromJson(Map<String, dynamic>.from(j['other'] as Map)) : null,
      members: (j['members'] as List? ?? [])
          .whereType<Map>()
          .map((e) => AppUser.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}
