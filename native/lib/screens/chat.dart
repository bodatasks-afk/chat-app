import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';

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
      appBar: AppBar(
        titleSpacing: 0,
        title: Row(
          children: [
            CircleAvatar(
              radius: 18,
              backgroundColor: kCard,
              backgroundImage:
                  chat.avatar != null ? NetworkImage(app.api.mediaUrl(chat.avatar!)) : null,
              child: chat.avatar == null
                  ? Text(chat.title.trim().isEmpty ? '?' : chat.title.trim().substring(0, 1),
                      style: const TextStyle(fontSize: 14))
                  : null,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(chat.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600)),
                  Text(subtitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: typingName != null
                            ? kAccent
                            : (isOnline ? const Color(0xFF34D399) : Colors.white54),
                      )),
                ],
              ),
            ),
          ],
        ),
      ),
      body: Column(
        children: [
          Expanded(
            child: app.loadingMessages
                ? const Center(child: CircularProgressIndicator())
                : msgs.isEmpty
                    ? const Center(
                        child: Text('ابدأ الكلام', style: TextStyle(color: Colors.white54)))
                    : ListView.builder(
                        controller: _scroll,
                        reverse: true,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        itemCount: msgs.length,
                        itemBuilder: (context, i) {
                          final index = msgs.length - 1 - i;
                          final m = msgs[index];
                          final mine = app.user != null && m.sender.id == app.user!.id;
                          return _bubble(context, app, chat, m, mine);
                        },
                      ),
          ),
          SafeArea(
            top: false,
            child: Container(
              padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
              color: kCard,
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _text,
                      minLines: 1,
                      maxLines: 5,
                      textInputAction: TextInputAction.send,
                      onChanged: _onChanged,
                      onSubmitted: (_) => _send(),
                      decoration: const InputDecoration(
                        hintText: 'اكتب رسالة',
                        isDense: true,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  SizedBox(
                    width: 46,
                    height: 46,
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        padding: EdgeInsets.zero,
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      ),
                      onPressed: _send,
                      child: const Icon(Icons.send_rounded, size: 20),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _bubble(BuildContext context, AppState app, Chat chat, Message m, bool mine) {
    final showName = !mine && chat.isGroup;
    final align = mine ? CrossAxisAlignment.end : CrossAxisAlignment.start;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Column(
        crossAxisAlignment: align,
        children: [
          if (showName)
            Padding(
              padding: const EdgeInsets.only(bottom: 2, right: 6, left: 6),
              child: Text(m.sender.name,
                  style: const TextStyle(fontSize: 11.5, color: Colors.white54)),
            ),
          Container(
            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: BoxDecoration(
              color: mine ? kMine : kCard,
              borderRadius: BorderRadius.only(
                topLeft: const Radius.circular(16),
                topRight: const Radius.circular(16),
                bottomLeft: Radius.circular(mine ? 16 : 4),
                bottomRight: Radius.circular(mine ? 4 : 16),
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (m.reply != null)
                  Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: Colors.black26,
                      borderRadius: BorderRadius.circular(8),
                      border: const Border(right: BorderSide(color: kAccent, width: 3)),
                    ),
                    child: Text(
                      '${m.reply!['senderName'] ?? ''}: ${m.reply!['body'] ?? ''}',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: Colors.white70),
                    ),
                  ),
                Text(
                  m.deleted ? 'رسالة محذوفة' : (m.body.isNotEmpty ? m.body : m.preview),
                  style: TextStyle(
                    fontSize: 15,
                    height: 1.35,
                    color: m.deleted ? Colors.white38 : Colors.white,
                    fontStyle: m.deleted ? FontStyle.italic : FontStyle.normal,
                  ),
                ),
                const SizedBox(height: 3),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (m.editedAt != null)
                      const Padding(
                        padding: EdgeInsets.only(left: 4),
                        child: Text('معدّلة',
                            style: TextStyle(fontSize: 10, color: Colors.white38)),
                      ),
                    Text(_time(m.createdAt),
                        style: const TextStyle(fontSize: 10.5, color: Colors.white38)),
                    if (mine)
                      Padding(
                        padding: const EdgeInsets.only(right: 4),
                        child: Icon(
                          m.pending
                              ? Icons.schedule
                              : (m.status == 'read'
                                  ? Icons.done_all
                                  : (m.status == 'delivered'
                                      ? Icons.done_all
                                      : Icons.done)),
                          size: 14,
                          color: m.status == 'read' ? kAccent : Colors.white38,
                        ),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
