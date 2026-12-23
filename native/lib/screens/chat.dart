import 'dart:async';
import 'dart:ui';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../games.dart';
import '../media.dart';
import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'profile.dart';

class ChatScreen extends StatefulWidget {
  final Chat chat;
  const ChatScreen({super.key, required this.chat});

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _text = TextEditingController();
  final _scroll = ScrollController();
  Timer? _typingTimer;
  bool _sentTyping = false;
  bool _uploading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      context.read<AppState>().openChat(widget.chat);
    });
  }

  @override
  void dispose() {
    _typingTimer?.cancel();
    final app = context.read<AppState>();
    if (_sentTyping) app.sendTyping(false);
    app.closeChat();
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _onChanged(String value) {
    final app = context.read<AppState>();
    if (value.trim().isNotEmpty && !_sentTyping) {
      _sentTyping = true;
      app.sendTyping(true);
    }
    _typingTimer?.cancel();
    _typingTimer = Timer(const Duration(seconds: 3), () {
      if (_sentTyping) {
        _sentTyping = false;
        app.sendTyping(false);
      }
    });
  }

  Future<void> _send() async {
    final app = context.read<AppState>();
    final value = _text.text;
    if (value.trim().isEmpty) return;
    _text.clear();
    if (_sentTyping) {
      _sentTyping = false;
      app.sendTyping(false);
    }
    await app.sendText(value);
    if (_scroll.hasClients) {
      _scroll.animateTo(0,
          duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
    }
  }

  String _time(int ms) {
    if (ms <= 0) return '';
    final d = DateTime.fromMillisecondsSinceEpoch(ms);
    return '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
  }

  Future<void> _attach() async {
    final choice = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Colors.transparent,
      builder: (_) => Container(
        margin: const EdgeInsets.all(12),
        decoration: glassDecoration(radius: 24),
        child: SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: const Icon(Icons.photo_library_outlined, color: kInk),
                title: const Text('من المعرض', style: TextStyle(color: kInk)),
                onTap: () => Navigator.pop(context, 'gallery'),
              ),
              ListTile(
                leading: const Icon(Icons.photo_camera_outlined, color: kInk),
                title: const Text('كاميرا', style: TextStyle(color: kInk)),
                onTap: () => Navigator.pop(context, 'camera'),
              ),
              ListTile(
                leading: const Icon(Icons.attach_file, color: kInk),
                title: const Text('ملف', style: TextStyle(color: kInk)),
                onTap: () => Navigator.pop(context, 'file'),
              ),
            ],
          ),
        ),
      ),
    );
    if (choice == null) return;

    String? path;
    String? name;
    if (choice == 'gallery' || choice == 'camera') {
      final picked = await ImagePicker().pickImage(
        source: choice == 'camera' ? ImageSource.camera : ImageSource.gallery,
        imageQuality: 88,
      );
      if (picked == null) return;
      path = picked.path;
      name = picked.name;
    } else {
      final res = await FilePicker.platform.pickFiles();
      if (res == null || res.files.isEmpty) return;
      final f = res.files.first;
      if (f.path == null) return;
      path = f.path;
      name = f.name;
    }
    if (!mounted) return;
    await _uploadAndSend(path!, name ?? 'file');
  }

  Future<void> _uploadAndSend(String path, String name) async {
    final app = context.read<AppState>();
    setState(() => _uploading = true);
    try {
      final up = await app.api.upload(path, name);
      final mime = (up['mime'] ?? '').toString();
      final type = mime.startsWith('image/')
          ? 'image'
          : mime.startsWith('video/')
              ? 'video'
              : mime.startsWith('audio/')
                  ? 'audio'
                  : 'file';
      await app.sendMedia(
        type: type,
        fileUrl: (up['url'] ?? '').toString(),
        fileName: (up['name'] ?? name).toString(),
      );
      if (_scroll.hasClients) _scroll.animateTo(0, duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('الرفع فشل: $e')));
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final chat = app.activeChat ?? widget.chat;
    final msgs = app.messages;
    final typingName = app.typing[chat.id];
    final isOnline = chat.other != null && app.online.contains(chat.other!.id);
    final subtitle = typingName != null && typingName.isNotEmpty
        ? 'بيكتب...'
        : (chat.isGroup
            ? '${chat.members.length} أعضاء'
            : (isOnline ? 'متصل دلوقتي' : 'مش متصل'));

    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          bottom: false,
          child: Column(
            children: [
              ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(6, 8, 12, 8),
                    decoration: BoxDecoration(
                      color: const Color(0x8C0A0E27),
                      border: Border(bottom: BorderSide(color: Colors.white.withValues(alpha: 0.1))),
                    ),
                    child: Row(
                      children: [
                        IconButton(
                          icon: const Icon(Icons.arrow_back_rounded, color: kInk),
                          onPressed: () => Navigator.of(context).maybePop(),
                        ),
                        GestureDetector(
                          onTap: () => _openProfile(context, app, chat),
                          child: Row(
                            children: [
                              GradientAvatar(
                                label: chat.title,
                                imageUrl: chat.avatar == null ? null : app.api.mediaUrl(chat.avatar!),
                                size: 38,
                                seed: chat.id,
                              ),
                              const SizedBox(width: 10),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    chat.title,
                                    style: const TextStyle(
                                      fontSize: 15.5,
                                      fontWeight: FontWeight.w700,
                                      color: Color(0xFFF7F5FF),
                                    ),
                                  ),
                                  Text(
                                    subtitle,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      color: typingName != null && typingName.isNotEmpty
                                          ? const Color(0xFFC4B5FD)
                                          : (isOnline ? const Color(0xFF34D399) : kMuted),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const Spacer(),
                        PopupMenuButton<String>(
                          icon: const Icon(Icons.sports_esports_outlined, color: kInk),
                          color: const Color(0xFF141833),
                          onSelected: (kind) async {
                            try {
                              final g = await app.startGame(kind);
                              final id = (g['id'] as num).toInt();
                              if (!context.mounted) return;
                              await Navigator.of(context).push(
                                MaterialPageRoute(builder: (_) => GameScreen(gameId: id)),
                              );
                            } catch (e) {
                              if (!context.mounted) return;
                              ScaffoldMessenger.of(context)
                                  .showSnackBar(SnackBar(content: Text('$e')));
                            }
                          },
                          itemBuilder: (_) => const [
                            PopupMenuItem(
                              value: 'xo',
                              child: Text('تيك تاك تو', style: TextStyle(color: kInk)),
                            ),
                            PopupMenuItem(
                              value: 'categories',
                              child: Text('ستوب', style: TextStyle(color: kInk)),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              Expanded(
                child: app.loadingMessages
                    ? const Center(child: CircularProgressIndicator())
                    : msgs.isEmpty
                        ? const Center(child: Text('ابدأ الكلام', style: TextStyle(color: kMuted)))
                        : ListView.builder(
                            controller: _scroll,
                            reverse: true,
                            padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
                            itemCount: msgs.length,
                            itemBuilder: (context, i) {
                              final index = msgs.length - 1 - i;
                              final m = msgs[index];
                              final mine = app.user != null && m.sender.id == app.user!.id;
                              return Dismissible(
                                key: ValueKey('msg-${m.id}'),
                                direction: DismissDirection.horizontal,
                                dismissThresholds: const {
                                  DismissDirection.startToEnd: 0.22,
                                  DismissDirection.endToStart: 0.22,
                                },
                                background: _swipeBackground(Alignment.centerRight),
                                secondaryBackground: _swipeBackground(Alignment.centerLeft),
                                confirmDismiss: (dir) async {
                                  app.setReply(m);
                                  return false;
                                },
                                child: _bubble(context, app, chat, m, mine, index),
                              );
                            },
                          ),
              ),
              if (app.replyTo != null) _replyBar(context, app, app.replyTo!),
              ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
                  child: Container(
                    padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
                    decoration: BoxDecoration(
                      color: const Color(0x9E0A0E27),
                      border: Border(top: BorderSide(color: Colors.white.withValues(alpha: 0.1))),
                    ),
                    child: SafeArea(
                      top: false,
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          GlassIconButton(
                            icon: Icons.add_rounded,
                            tooltip: 'إرفاق',
                            onPressed: _uploading ? null : _attach,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _text,
                              minLines: 1,
                              maxLines: 5,
                              style: const TextStyle(color: kInk, fontSize: 14.5),
                              textInputAction: TextInputAction.send,
                              onChanged: _onChanged,
                              onSubmitted: (_) => _send(),
                              decoration: glassInput(hint: 'اكتب رسالة'),
                            ),
                          ),
                          const SizedBox(width: 8),
                          GestureDetector(
                            onTap: _uploading ? null : _send,
                            child: Container(
                              width: 46,
                              height: 46,
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(16),
                                gradient: const LinearGradient(
                                  begin: Alignment.topLeft,
                                  end: Alignment.bottomRight,
                                  colors: kBrandGradient,
                                  stops: [0, 0.5, 1],
                                ),
                                boxShadow: const [
                                  BoxShadow(color: Color(0x8C6366F1), blurRadius: 28, offset: Offset(0, 12)),
                                ],
                              ),
                              child: _uploading
                                  ? const Padding(
                                      padding: EdgeInsets.all(13),
                                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                    )
                                  : const Icon(Icons.send_rounded, size: 20, color: Colors.white),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _swipeBackground(Alignment align) {
    return Container(
      alignment: align,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      child: const Icon(Icons.reply_rounded, color: Color(0xFFC4B5FD), size: 22),
    );
  }

  Widget _replyBar(BuildContext context, AppState app, Message m) {
    final label = m.deleted
        ? 'رسالة محذوفة'
        : (m.type == 'text'
            ? (m.body.isNotEmpty ? m.body : m.preview)
            : m.preview);
    return Container(
      margin: const EdgeInsets.fromLTRB(10, 0, 10, 6),
      padding: const EdgeInsets.fromLTRB(10, 8, 6, 8),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0x2EFFFFFF), Color(0x14FFFFFF)],
        ),
        borderRadius: BorderRadius.circular(14),
        border: Border(
          right: const BorderSide(color: Color(0xFFA78BFA), width: 3),
          top: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
          bottom: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
          left: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
        ),
      ),
      child: Row(
        children: [
          const Icon(Icons.reply_rounded, size: 18, color: Color(0xFFC4B5FD)),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'رد على ${m.sender.name}',
                  style: const TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFFC4B5FD),
                  ),
                ),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, color: kMuted),
                ),
              ],
            ),
          ),
          IconButton(
            icon: const Icon(Icons.close, size: 18, color: kMuted),
            onPressed: () => app.setReply(null),
          ),
        ],
      ),
    );
  }

  void _openProfile(BuildContext context, AppState app, Chat chat) {
    final target = chat.other ?? (chat.members.length == 1 ? chat.members.first : null);
    if (target == null) return;
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => ProfileScreen(user: target)),
    );
  }

  Widget _bubble(BuildContext context, AppState app, Chat chat, Message m, bool mine, int index) {
    final showName = !mine && chat.isGroup;
    final align = mine ? CrossAxisAlignment.end : CrossAxisAlignment.start;
    final radius = BorderRadius.only(
      topLeft: const Radius.circular(20),
      topRight: const Radius.circular(20),
      bottomLeft: Radius.circular(mine ? 7 : 20),
      bottomRight: Radius.circular(mine ? 20 : 7),
    );

    Widget content;
    if (m.type == 'image' && m.file != null) {
      content = ChatImage(file: m.file!, url: app.api.mediaUrl(m.file!.url));
    } else if (m.type == 'video' && m.file != null) {
      content = ChatVideo(url: app.api.mediaUrl(m.file!.url));
    } else if (m.type == 'audio' && m.file != null) {
      content = ChatAudio(url: app.api.mediaUrl(m.file!.url));
    } else if (m.type == 'file' && m.file != null) {
      content = ChatFileTile(file: m.file!);
    } else if (m.type == 'game') {
      final gid = int.tryParse(m.body.trim());
      content = gid == null
          ? const Text('لعبة')
          : GameCard(gameId: gid, mine: mine);
    } else {
      content = Text(
        m.deleted ? 'رسالة محذوفة' : (m.body.isNotEmpty ? m.body : m.preview),
        style: TextStyle(
          fontSize: 14.5,
          height: 1.6,
          color: m.deleted ? Colors.white38 : (mine ? Colors.white : const Color(0xFFF5F2FF)),
          fontStyle: m.deleted ? FontStyle.italic : FontStyle.normal,
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: align,
        children: [
          if (showName)
            Padding(
              padding: const EdgeInsets.only(bottom: 3, right: 8, left: 8),
              child: Text(
                m.sender.name,
                style: const TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: Color(0xFFC4B5FD),
                ),
              ),
            ),
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.8),
            child: Container(
              padding: const EdgeInsets.fromLTRB(13, 9, 13, 7),
              decoration: BoxDecoration(
                borderRadius: radius,
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: mine
                      ? kBrandGradient
                      : const [Color(0x26FFFFFF), Color(0x0FFFFFFF)],
                  stops: mine ? const [0, 0.48, 1] : const [0, 1],
                ),
                border: Border.all(
                  color: mine ? Colors.transparent : Colors.white.withValues(alpha: 0.16),
                ),
                boxShadow: mine
                    ? const [BoxShadow(color: Color(0x804F46E5), blurRadius: 36, offset: Offset(0, 16))]
                    : const [BoxShadow(color: Color(0x5903061A), blurRadius: 26, offset: Offset(0, 10))],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (m.reply != null)
                    Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      padding: const EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        color: Colors.black.withValues(alpha: 0.22),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        '${m.reply!['senderName'] ?? ''}: ${m.reply!['body'] ?? ''}',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12, color: Colors.white70),
                      ),
                    ),
                  content,
                  const SizedBox(height: 3),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (m.editedAt != null)
                        Padding(
                          padding: const EdgeInsets.only(left: 4),
                          child: Text('معدّلة',
                              style: TextStyle(
                                  fontSize: 10, color: mine ? Colors.white70 : kMuted)),
                        ),
                      Text(
                        _time(m.createdAt),
                        style: TextStyle(fontSize: 10.5, color: mine ? Colors.white70 : kMuted),
                      ),
                      if (mine)
                        Padding(
                          padding: const EdgeInsets.only(right: 4),
                          child: Icon(
                            m.pending
                                ? Icons.schedule
                                : (m.status == 'read' || m.status == 'delivered'
                                    ? Icons.done_all
                                    : Icons.done),
                            size: 14,
                            color: Colors.white70,
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
