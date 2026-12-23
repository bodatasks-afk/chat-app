import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'chat.dart';
import 'settings.dart';
import 'profile.dart';

class ChatsScreen extends StatefulWidget {
  const ChatsScreen({super.key});

  @override
  State<ChatsScreen> createState() => _ChatsScreenState();
}

class _ChatsScreenState extends State<ChatsScreen> {
  String _q = '';
  StreamSubscription<Message>? _sub;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final app = context.read<AppState>();
      _sub = app.incoming.listen((m) {
        if (!mounted) return;
        final chat = app.chats.where((c) => c.id == m.chatId).toList();
        final title = chat.isEmpty ? m.sender.name : chat.first.title;
        if (chat.isNotEmpty && chat.first.muted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            duration: const Duration(seconds: 3),
            content: Text('$title: ${m.preview}',
                maxLines: 1, overflow: TextOverflow.ellipsis),
            action: SnackBarAction(
              label: 'افتح',
              onPressed: () {
                if (chat.isEmpty) return;
                Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => ChatScreen(chat: chat.first)),
                );
              },
            ),
          ),
        );
      });
    });
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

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
    final chats = _q.trim().isEmpty
        ? app.chats
        : app.chats.where((c) => c.title.toLowerCase().contains(_q.trim().toLowerCase())).toList();

    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          bottom: false,
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 10),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          GradientText(
                            app.appName,
                            style: const TextStyle(
                              fontSize: 26,
                              fontWeight: FontWeight.w800,
                              letterSpacing: -0.6,
                            ),
                          ),
                          Text(
                            app.user == null ? '' : '@${app.user!.username}',
                            textDirection: TextDirection.ltr,
                            style: const TextStyle(fontSize: 11.5, color: kMuted),
                          ),
                        ],
                      ),
                    ),
                    GlassIconButton(
                      icon: Icons.settings_outlined,
                      tooltip: 'الإعدادات',
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => const SettingsScreen()),
                      ),
                    ),
                    const SizedBox(width: 8),
                    GlassIconButton(
                      icon: Icons.refresh_rounded,
                      tooltip: 'تحديث',
                      onPressed: app.loadChats,
                    ),
                    const SizedBox(width: 8),
                    GestureDetector(
                      onTap: () => Navigator.of(context).push(
                        MaterialPageRoute(builder: (_) => ProfileScreen(user: app.user!)),
                      ),
                      child: GradientAvatar(
                        label: app.user?.name ?? '',
                        imageUrl: app.user?.avatar == null ? null : app.api.mediaUrl(app.user!.avatar!),
                        size: 40,
                        seed: 0,
                      ),
                    ),
                  ],
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                child: TextField(
                  style: const TextStyle(color: kInk, fontSize: 14),
                  onChanged: (v) => setState(() => _q = v),
                  decoration: glassInput(
                    hint: 'ابحث في المحادثات',
                    suffix: const Icon(Icons.search, size: 20, color: Color(0xFF9A93C4)),
                  ),
                ),
              ),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: app.loadChats,
                  child: chats.isEmpty
                      ? ListView(
                          children: [
                            SizedBox(height: MediaQuery.of(context).size.height * 0.22),
                            Center(
                              child: app.loadingChats
                                  ? const CircularProgressIndicator()
                                  : const Text('مفيش محادثات لسه',
                                      style: TextStyle(color: kMuted)),
                            ),
                          ],
                        )
                      : ListView.separated(
                          padding: const EdgeInsets.fromLTRB(12, 0, 12, 20),
                          itemCount: chats.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 10),
                          itemBuilder: (context, i) => _row(context, app, chats[i], i),
                        ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _row(BuildContext context, AppState app, Chat c, int index) {
    final last = c.lastMessage;
    final isOnline = c.other != null && app.online.contains(c.other!.id);
    final preview = last == null ? 'ابدأ المحادثة' : last.preview;
    final prefix = last != null &&
            c.isGroup &&
            last.type == 'text' &&
            last.sender.id != (app.user?.id ?? 0)
        ? '${last.sender.name.split(' ').first}: '
        : '';

    return Container(
      decoration: glassDecoration(),
      child: Material(
        color: Colors.transparent,
        borderRadius: BorderRadius.circular(kRadius),
        child: InkWell(
          borderRadius: BorderRadius.circular(kRadius),
          onTap: () {
            Navigator.of(context).push(
              MaterialPageRoute(builder: (_) => ChatScreen(chat: c)),
            );
          },
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            child: Row(
              children: [
                Stack(
                  children: [
                    GradientAvatar(
                      label: c.title,
                      imageUrl: c.avatar == null ? null : app.api.mediaUrl(c.avatar!),
                      size: 48,
                      seed: index,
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
                            border: Border.all(color: const Color(0xFF0A0E27), width: 2),
                          ),
                        ),
                      ),
                  ],
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              c.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontWeight: FontWeight.w600,
                                fontSize: 14.5,
                                color: Color(0xFFF7F5FF),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          Text(
                            _time(last?.createdAt ?? c.updatedAt),
                            style: const TextStyle(fontSize: 11, color: kMuted),
                          ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '$prefix$preview',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12.5,
                                color: c.unread > 0 ? kInk : kMuted,
                              ),
                            ),
                          ),
                          if (c.muted)
                            const Padding(
                              padding: EdgeInsets.only(left: 4),
                              child: Icon(Icons.volume_off, size: 15, color: kMuted),
                            ),
                          if (c.unread > 0) ...[
                            const SizedBox(width: 6),
                            UnreadBadge(count: c.unread),
                          ],
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
