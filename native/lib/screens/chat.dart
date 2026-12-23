import 'dart:async';
import 'dart:ui';

import 'package:file_selector/file_selector.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../games.dart';
import '../media.dart';
import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'search.dart';
import 'profile.dart';

class ChatScreen extends StatefulWidget {
  final Chat chat;
  ChatScreen({super.key, required this.chat});

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _text = TextEditingController();
  final _scroll = ScrollController();
  Timer? _typingTimer;
  bool _sentTyping = false;
  bool _uploading = false;
  final Set<int> _forwardSel = <int>{};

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
    _typingTimer = Timer(Duration(seconds: 3), () {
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
          duration: Duration(milliseconds: 200), curve: Curves.easeOut);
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
        margin: EdgeInsets.all(12),
        decoration: glassDecoration(radius: 24),
        child: SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: Icon(Icons.photo_library_outlined, color: kInk),
                title: Text('من المعرض', style: TextStyle(color: kInk)),
                onTap: () => Navigator.pop(context, 'gallery'),
              ),
              ListTile(
                leading: Icon(Icons.photo_camera_outlined, color: kInk),
                title: Text('كاميرا', style: TextStyle(color: kInk)),
                onTap: () => Navigator.pop(context, 'camera'),
              ),
              ListTile(
                leading: Icon(Icons.attach_file, color: kInk),
                title: Text('ملف', style: TextStyle(color: kInk)),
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
      final f = await openFile();
      if (f == null) return;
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
      if (_scroll.hasClients) _scroll.animateTo(0, duration: Duration(milliseconds: 200), curve: Curves.easeOut);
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
                    padding: EdgeInsets.fromLTRB(6, 8, 12, 8),
                    decoration: BoxDecoration(
                      color: pal.headerBg,
                      border: Border(bottom: BorderSide(color: Colors.white.withValues(alpha: 0.1))),
                    ),
                    child: Row(
                      children: [
                        IconButton(
                          icon: Icon(Icons.arrow_back_rounded, color: kInk),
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
                              SizedBox(width: 10),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    chat.title,
                                    style: TextStyle(
                                      fontSize: 15.5,
                                      fontWeight: FontWeight.w700,
                                      color: kInk,
                                    ),
                                  ),
                                  Text(
                                    subtitle,
                                    style: TextStyle(
                                      fontSize: 11.5,
                                      color: typingName != null && typingName.isNotEmpty
                                          ? Color(0xFFC4B5FD)
                                          : (isOnline ? Color(0xFF34D399) : kMuted),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        Spacer(),
                        IconButton(
                          icon: Icon(Icons.search_rounded, color: kInk),
                          onPressed: () => Navigator.of(context).push(
                            MaterialPageRoute(
                              builder: (_) => SearchScreen(chatId: chat.id, chatTitle: chat.title),
                            ),
                          ),
                        ),
                        PopupMenuButton<String>(
                          icon: Icon(Icons.sports_esports_outlined, color: kInk),
                          color: pal.light ? Colors.white : const Color(0xFF141833),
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
                          itemBuilder: (_) => [
                            PopupMenuItem(
                              value: 'xo',
                              child: Text('إكس أو', style: TextStyle(color: kInk)),
                            ),
                            PopupMenuItem(
                              value: 'categories',
                              child: Text('اسم حيوان نبات', style: TextStyle(color: kInk)),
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
                    ? Center(child: CircularProgressIndicator())
                    : msgs.isEmpty
                        ? Center(child: Text('ابدأ الكلام', style: TextStyle(color: kMuted)))
                        : ListView.builder(
                            controller: _scroll,
                            reverse: true,
                            padding: EdgeInsets.fromLTRB(12, 12, 12, 8),
                            itemCount: msgs.length,
                            itemBuilder: (context, i) {
                              final index = msgs.length - 1 - i;
                              final m = msgs[index];
                              final mine = app.user != null && m.sender.id == app.user!.id;
                              return Dismissible(
                                key: ValueKey('msg-${m.id}'),
                                direction: DismissDirection.horizontal,
                                dismissThresholds: {
                                  DismissDirection.startToEnd: 0.22,
                                  DismissDirection.endToStart: 0.22,
                                },
                                background: _swipeBackground(Alignment.centerRight),
                                secondaryBackground: _swipeBackground(Alignment.centerLeft),
                                confirmDismiss: (dir) async {
                                  app.setReply(m);
                                  return false;
                                },
                                child: GestureDetector(
                                  onLongPress: () => _showActions(context, app, m, mine),
                                  child: _bubble(context, app, chat, m, mine, index),
                                ),
                              );
                            },
                          ),
              ),
              if (app.replyTo != null) _replyBar(context, app, app.replyTo!),
              ClipRect(
                child: BackdropFilter(
                  filter: ImageFilter.blur(sigmaX: 22, sigmaY: 22),
                  child: Container(
                    padding: EdgeInsets.fromLTRB(10, 8, 10, 8),
                    decoration: BoxDecoration(
                      color: pal.composerBg,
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
                          SizedBox(width: 8),
                          Expanded(
                            child: TextField(
                              controller: _text,
                              minLines: 1,
                              maxLines: 5,
                              style: TextStyle(color: kInk, fontSize: 14.5),
                              textInputAction: TextInputAction.send,
                              onChanged: _onChanged,
                              onSubmitted: (_) => _send(),
                              decoration: glassInput(hint: 'اكتب رسالة'),
                            ),
                          ),
                          SizedBox(width: 8),
                          GestureDetector(
                            onTap: _uploading ? null : _send,
                            child: Container(
                              width: 46,
                              height: 46,
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(16),
                                gradient: LinearGradient(
                                  begin: Alignment.topLeft,
                                  end: Alignment.bottomRight,
                                  colors: kBrandGradient,
                                  stops: [0, 0.5, 1],
                                ),
                                boxShadow: [
                                  BoxShadow(color: Color(0x8C6366F1), blurRadius: 28, offset: Offset(0, 12)),
                                ],
                              ),
                              child: _uploading
                                  ? Padding(
                                      padding: EdgeInsets.all(13),
                                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                                    )
                                  : Icon(Icons.send_rounded, size: 20, color: Colors.white),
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


  static const _quickEmoji = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

  Future<void> _showActions(BuildContext context, AppState app, Message m, bool mine) async {
    if (m.pending) return;
    final chosen = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: pal.light ? Colors.white : const Color(0xFF151A34),
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
      ),
      builder: (ctx) {
        Widget item(String id, IconData icon, String label, {Color? color}) => ListTile(
              dense: true,
              leading: Icon(icon, size: 20, color: color ?? kInk),
              title: Text(label, style: TextStyle(color: color ?? kInk, fontSize: 14)),
              onTap: () => Navigator.pop(ctx, id),
            );
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 10),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: _quickEmoji
                      .map((e) => InkWell(
                            borderRadius: BorderRadius.circular(20),
                            onTap: () => Navigator.pop(ctx, 'react:$e'),
                            child: Padding(
                              padding: const EdgeInsets.all(6),
                              child: Text(e, style: const TextStyle(fontSize: 24)),
                            ),
                          ))
                      .toList(),
                ),
              ),
              const Divider(height: 1),
              item('reply', Icons.reply_rounded, 'رد'),
              if (!m.deleted && m.type == 'text' && m.body.isNotEmpty)
                item('copy', Icons.copy_rounded, 'نسخ'),
              if (!m.deleted) item('forward', Icons.forward_rounded, 'تحويل'),
              if (mine && !m.deleted && m.type == 'text')
                item('edit', Icons.edit_rounded, 'تعديل'),
              item(m.pinned ? 'unpin' : 'pin', Icons.push_pin_outlined,
                  m.pinned ? 'إلغاء التثبيت' : 'تثبيت'),
              if (mine || !m.deleted)
                item('delete', Icons.delete_outline_rounded, 'حذف',
                    color: const Color(0xFFFB7185)),
            ],
          ),
        );
      },
    );
    if (chosen == null) return;
    try {
      if (chosen.startsWith('react:')) {
        await app.react(m.id, chosen.substring(6));
      } else if (chosen == 'reply') {
        app.setReply(m);
      } else if (chosen == 'copy') {
        await Clipboard.setData(ClipboardData(text: m.body));
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('اتنسخت')));
        }
      } else if (chosen == 'forward') {
        await _forwardDialog(app, m);
      } else if (chosen == 'edit') {
        await _editDialog(app, m);
      } else if (chosen == 'pin') {
        await app.pinMessage(m.id, true);
      } else if (chosen == 'unpin') {
        await app.pinMessage(m.id, false);
      } else if (chosen == 'delete') {
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            title: const Text('حذف الرسالة؟'),
            content: const Text('هتتشال من عند كل الأعضاء.'),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
              TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('حذف')),
            ],
          ),
        );
        if (ok == true) await app.deleteMessage(m.id);
      }
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _editDialog(AppState app, Message m) async {
    final ctrl = TextEditingController(text: m.body);
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('تعديل الرسالة'),
        content: TextField(controller: ctrl, maxLines: 4, autofocus: true),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('إلغاء')),
          TextButton(onPressed: () => Navigator.pop(ctx, ctrl.text), child: const Text('حفظ')),
        ],
      ),
    );
    final v = (text ?? '').trim();
    if (v.isNotEmpty && v != m.body) await app.editMessage(m.id, v);
  }

  Future<void> _forwardDialog(AppState app, Message m) async {
    final picks = await showModalBottomSheet<List<int>>(
      context: context,
      backgroundColor: pal.light ? Colors.white : const Color(0xFF151A34),
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSt) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: <Widget>[
            ...app.chats.map((c) => CheckboxListTile(
                    value: _forwardSel.contains(c.id),
                    onChanged: (v) => setSt(() {
                      if (v == true) {
                        _forwardSel.add(c.id);
                      } else {
                        _forwardSel.remove(c.id);
                      }
                    }),
                    title: Text(c.title, style: TextStyle(color: kInk)),
                    secondary: GradientAvatar(label: c.title, size: 34, seed: c.id),
                    controlAffinity: ListTileControlAffinity.trailing,
                  )),
            Padding(
              padding: const EdgeInsets.all(12),
              child: FilledButton(
                onPressed: () => Navigator.pop(ctx, _forwardSel.toList()),
                child: const Text('تحويل'),
              ),
            ),
          ],
        ),
      ),
      ),
    );
    if (picks != null && picks.isNotEmpty) {
      final n = await app.forwardMessage(m.id, picks);
      _forwardSel.clear();
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('اتحوّلت لـ$n محادثة')));
      }
    }
  }

  Widget _swipeBackground(Alignment align) {
    return Container(
      alignment: align,
      padding: EdgeInsets.symmetric(horizontal: 18),
      child: Icon(Icons.reply_rounded, color: Color(0xFFC4B5FD), size: 22),
    );
  }

  Widget _replyBar(BuildContext context, AppState app, Message m) {
    final label = m.deleted
        ? 'رسالة محذوفة'
        : (m.type == 'text'
            ? (m.body.isNotEmpty ? m.body : m.preview)
            : m.preview);
    return Container(
      margin: EdgeInsets.fromLTRB(10, 0, 10, 6),
      padding: EdgeInsets.fromLTRB(10, 8, 6, 8),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0x2EFFFFFF), Color(0x14FFFFFF)],
        ),
        borderRadius: BorderRadius.circular(14),
        border: Border(
          right: BorderSide(color: Color(0xFFA78BFA), width: 3),
          top: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
          bottom: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
          left: BorderSide(color: Colors.white.withValues(alpha: 0.12)),
        ),
      ),
      child: Row(
        children: [
          Icon(Icons.reply_rounded, size: 18, color: Color(0xFFC4B5FD)),
          SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  'رد على ${m.sender.name}',
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFFC4B5FD),
                  ),
                ),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12.5, color: kMuted),
                ),
              ],
            ),
          ),
          IconButton(
            icon: Icon(Icons.close, size: 18, color: kMuted),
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
      topLeft: Radius.circular(20),
      topRight: Radius.circular(20),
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
          ? Text('لعبة')
          : GameCard(gameId: gid, mine: mine);
    } else {
      content = Text(
        m.deleted ? 'رسالة محذوفة' : (m.body.isNotEmpty ? m.body : m.preview),
        style: TextStyle(
          fontSize: 14.5,
          height: 1.6,
          color: m.deleted
              ? (pal.light ? pal.muted : Colors.white38)
              : (mine ? pal.outInk : (pal.light ? pal.ink : Color(0xFFF5F2FF))),
          fontStyle: m.deleted ? FontStyle.italic : FontStyle.normal,
        ),
      );
    }

    return Padding(
      padding: EdgeInsets.symmetric(vertical: 4),
      child: Column(
        crossAxisAlignment: align,
        children: [
          if (showName)
            Padding(
              padding: EdgeInsets.only(bottom: 3, right: 8, left: 8),
              child: Text(
                m.sender.name,
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: pal.light ? Color(0xFF5B21B6) : Color(0xFFC4B5FD),
                ),
              ),
            ),
          ConstrainedBox(
            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.8),
            child: Container(
              padding: EdgeInsets.fromLTRB(13, 9, 13, 7),
              decoration: BoxDecoration(
                borderRadius: radius,
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: mine
                      ? kBrandGradient
                      : [Color(0x26FFFFFF), Color(0x0FFFFFFF)],
                  stops: mine ? [0, 0.48, 1] : [0, 1],
                ),
                border: Border.all(
                  color: mine ? Colors.transparent : Colors.white.withValues(alpha: 0.16),
                ),
                boxShadow: mine
                    ? [BoxShadow(color: Color(0x804F46E5), blurRadius: 36, offset: Offset(0, 16))]
                    : [BoxShadow(color: Color(0x5903061A), blurRadius: 26, offset: Offset(0, 10))],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (m.reply != null)
                    Container(
                      margin: EdgeInsets.only(bottom: 6),
                      padding: EdgeInsets.all(6),
                      decoration: BoxDecoration(
                        color: pal.light
                            ? Colors.black.withValues(alpha: 0.06)
                            : Colors.black.withValues(alpha: 0.22),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        '${m.reply!['senderName'] ?? ''}: ${m.reply!['body'] ?? ''}',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          color: mine ? Colors.white70 : (pal.light ? pal.ink : Colors.white70),
                        ),
                      ),
                    ),
                  content,
                  SizedBox(height: 3),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (m.editedAt != null)
                        Padding(
                          padding: EdgeInsets.only(left: 4),
                          child: Text('معدّلة',
                              style: TextStyle(
                                  fontSize: 10,
                                  color: mine ? Colors.white70 : (pal.light ? pal.muted : kMuted))),
                        ),
                      Text(
                        _time(m.createdAt),
                        style: TextStyle(
                          fontSize: 10.5,
                          color: mine ? Colors.white70 : (pal.light ? pal.muted : kMuted),
                        ),
                      ),
                      if (mine)
                        Padding(
                          padding: EdgeInsets.only(right: 4),
                          child: Icon(
                            m.pending
                                ? Icons.schedule
                                : (m.status == 'read' || m.status == 'delivered'
                                    ? Icons.done_all
                                    : Icons.done),
                            size: 14,
                            color: mine ? Colors.white70 : pal.muted,
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          if (m.reactions.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 3, right: 6, left: 6),
              child: Wrap(
                spacing: 4,
                children: m.reactions
                    .map((r) => Container(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: (r['me'] == true ? pal.brand : Colors.black).withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            '${r['emoji'] ?? ''} ${r['count'] ?? 1}',
                            style: TextStyle(fontSize: 11, color: kInk),
                          ),
                        ))
                    .toList(),
              ),
            ),
        ],
      ),
    );
  }
}
