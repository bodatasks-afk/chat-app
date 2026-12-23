import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../store.dart';
import '../theme.dart';
import 'chat.dart';

/// مركز الإشعارات — نفس /api/notifications اللي الموقع بيستخدمه.
class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen> {
  List<Map<String, dynamic>> _items = [];
  bool _loading = true;
  String? _err;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final app = context.read<AppState>();
    try {
      final d = await app.api.get('/api/notifications');
      if (!mounted) return;
      setState(() {
        _items = (d['notifications'] as List? ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loading = false;
      });
      await app.api.post('/api/notifications/read', {});
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _err = '$e';
        _loading = false;
      });
    }
  }

  String _time(int ms) {
    if (ms <= 0) return '';
    final d = DateTime.fromMillisecondsSinceEpoch(ms);
    final now = DateTime.now();
    final hm =
        '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
    if (d.year == now.year && d.month == now.month && d.day == now.day) return hm;
    return '${d.day}/${d.month}';
  }

  Future<void> _open(Map<String, dynamic> n) async {
    final app = context.read<AppState>();
    final chatId = (n['chat_id'] as num?)?.toInt();
    if (chatId == null) return;
    if (app.chats.every((c) => c.id != chatId)) await app.loadChats();
    final match = app.chats.where((c) => c.id == chatId).toList();
    if (match.isEmpty || !mounted) return;
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => ChatScreen(chat: match.first)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(6, 8, 12, 8),
                child: Row(
                  children: [
                    IconButton(
                      icon: Icon(Icons.arrow_back_rounded, color: kInk),
                      onPressed: () => Navigator.of(context).maybePop(),
                    ),
                    Text('الإشعارات',
                        style: TextStyle(
                            fontSize: 16, fontWeight: FontWeight.w700, color: kInk)),
                  ],
                ),
              ),
              if (_loading) LinearProgressIndicator(minHeight: 2),
              if (_err != null)
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(_err!, style: TextStyle(color: Color(0xFFFB7185))),
                ),
              Expanded(
                child: ListView.separated(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 20),
                  itemCount: _items.length,
                  separatorBuilder: (_, __) => SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final n = _items[i];
                    final unread = n['read'] != 1 && n['read'] != true;
                    return GestureDetector(
                      onTap: () => _open(n),
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: pal.light
                              ? Colors.white
                              : Colors.white.withValues(alpha: unread ? 0.10 : 0.05),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: pal.glassBorder),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              n['kind'] == 'message'
                                  ? Icons.chat_bubble_outline_rounded
                                  : Icons.notifications_none_rounded,
                              size: 18,
                              color: pal.brand,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    (n['title'] ?? '').toString(),
                                    style: TextStyle(
                                        fontSize: 14,
                                        fontWeight: FontWeight.w700,
                                        color: kInk),
                                  ),
                                  const SizedBox(height: 2),
                                  Text(
                                    (n['body'] ?? '').toString(),
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(fontSize: 12.5, color: kMuted),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              _time((n['created_at'] as num?)?.toInt() ?? 0),
                              style: TextStyle(fontSize: 11, color: kMuted),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
