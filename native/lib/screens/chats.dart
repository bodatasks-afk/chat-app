import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'chat.dart';

class ChatsScreen extends StatelessWidget {
  const ChatsScreen({super.key});

  String _time(int ms) {
    if (ms <= 0) return '';
    final d = DateTime.fromMillisecondsSinceEpoch(ms);
    final now = DateTime.now();
    final hm = '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
    if (d.year == now.year && d.month == now.month && d.day == now.day) return hm;
    return '${d.day}/${d.month}';
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    return Scaffold(
      appBar: AppBar(
        title: Text(app.appName, style: const TextStyle(fontWeight: FontWeight.bold)),
        actions: [
          IconButton(
            tooltip: 'تحديث',
            icon: const Icon(Icons.refresh),
            onPressed: app.loadChats,
          ),
          IconButton(
            tooltip: 'خروج',
            icon: const Icon(Icons.logout),
            onPressed: () => app.logout(),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: app.loadChats,
        child: app.chats.isEmpty
            ? ListView(
                children: [
                  SizedBox(height: MediaQuery.of(context).size.height * 0.25),
                  Center(
                    child: app.loadingChats
                        ? const CircularProgressIndicator()
                        : const Text('مفيش محادثات لسه', style: TextStyle(color: Colors.white70)),
                  ),
                ],
              )
            : ListView.separated(
                itemCount: app.chats.length,
                separatorBuilder: (_, __) => const Divider(height: 1, color: Color(0xFF232A55)),
                itemBuilder: (context, i) => _row(context, app, app.chats[i]),
              ),
      ),
    );
  }

  Widget _row(BuildContext context, AppState app, Chat c) {
    final last = c.lastMessage;
    final isOnline = c.other != null && app.online.contains(c.other!.id);
    final preview = last == null ? 'ابدأ المحادثة' : last.preview;
    final prefix = last != null && c.isGroup && last.type == 'text' && last.sender.id != (app.user?.id ?? 0)
        ? '${last.sender.name.split(' ').first}: '
        : '';
    return ListTile(
      onTap: () {
        Navigator.of(context).push(
          MaterialPageRoute(builder: (_) => ChatScreen(chat: c)),
        );
      },
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
      leading: Stack(
        children: [
          CircleAvatar(
            radius: 26,
            backgroundColor: kCard,
            backgroundImage: c.avatar != null ? NetworkImage(app.api.mediaUrl(c.avatar!)) : null,
            child: c.avatar == null
                ? Text(
                    c.title.trim().isEmpty ? '?' : c.title.trim().substring(0, 1),
                    style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
                  )
                : null,
          ),
          if (isOnline)
            Positioned(
              bottom: 1,
              left: 1,
              child: Container(
                width: 13,
                height: 13,
                decoration: BoxDecoration(
                  color: const Color(0xFF34D399),
                  shape: BoxShape.circle,
                  border: Border.all(color: kInk, width: 2),
                ),
              ),
            ),
        ],
      ),
      title: Row(
        children: [
          Expanded(
            child: Text(
              c.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15.5),
            ),
          ),
          Text(_time(last?.createdAt ?? c.updatedAt),
              style: const TextStyle(fontSize: 11.5, color: Colors.white54)),
        ],
      ),
      subtitle: Padding(
        padding: const EdgeInsets.only(top: 3),
        child: Row(
          children: [
            Expanded(
              child: Text(
                '$prefix$preview',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  color: c.unread > 0 ? Colors.white : Colors.white60,
                ),
              ),
            ),
            if (c.muted) const Padding(
              padding: EdgeInsets.only(left: 4),
              child: Icon(Icons.volume_off, size: 15, color: Colors.white38),
            ),
            if (c.unread > 0)
              Container(
                margin: const EdgeInsets.only(left: 6),
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                constraints: const BoxConstraints(minWidth: 20),
                decoration: BoxDecoration(
                  color: kAccent,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  c.unread > 99 ? '99+' : '${c.unread}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
