import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../store.dart';
import 'notifications.dart';
import 'profile.dart';
import '../theme.dart';

class SettingsScreen extends StatelessWidget {
  final bool embedded;
  const SettingsScreen({super.key, this.embedded = false});

  Future<void> _setLevel(BuildContext context, int chatId, String level) async {
    final app = context.read<AppState>();
    try {
      await app.api.post('/api/chats/$chatId/notify', {'level': level});
      await app.loadChats();
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final content = Column(
            children: [
              Padding(
                padding: EdgeInsets.fromLTRB(6, 6, 14, 6),
                child: Row(
                  children: [
                    if (!embedded)
                      IconButton(
                        icon: Icon(Icons.arrow_back_rounded, color: kInk),
                        onPressed: () => Navigator.of(context).maybePop(),
                      ),
                    Text('الإعدادات',
                        style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kInk)),
                  ],
                ),
              ),
              Expanded(
                child: ListView(
                  padding: EdgeInsets.fromLTRB(14, 6, 14, 24),
                  children: [
                    GlassPanel(
                      padding: EdgeInsets.zero,
                      child: Column(
                        children: [
                          ListTile(
                            leading: Icon(Icons.person_outline, color: kInk),
                            title: Text('بروفايلي', style: TextStyle(color: kInk)),
                            trailing: Icon(Icons.chevron_left, color: kMuted),
                            onTap: () {
                              final me = app.user;
                              if (me == null) return;
                              Navigator.of(context).push(
                                MaterialPageRoute(builder: (_) => ProfileScreen(user: me)),
                              );
                            },
                          ),
                          Divider(height: 1, color: Colors.white.withValues(alpha: 0.08)),
                          ListTile(
                            leading: Icon(Icons.notifications_none_rounded, color: kInk),
                            title: Text('الإشعارات', style: TextStyle(color: kInk)),
                            subtitle: Text('كل التنبيهات اللي وصلتك',
                                style: TextStyle(color: kMuted, fontSize: 12)),
                            trailing: Icon(Icons.chevron_left, color: kMuted),
                            onTap: () => Navigator.of(context).push(
                              MaterialPageRoute(builder: (_) => const NotificationsScreen()),
                            ),
                          ),
                          Divider(height: 1, color: Colors.white.withValues(alpha: 0.08)),
                          ListTile(
                            leading: Icon(Icons.cleaning_services_outlined, color: kInk),
                            title: Text('مسح الكاش', style: TextStyle(color: kInk)),
                            subtitle: Text('الصور المؤقتة المحفوظة على الجهاز',
                                style: TextStyle(color: kMuted, fontSize: 12)),
                            onTap: () {
                              PaintingBinding.instance.imageCache.clear();
                              PaintingBinding.instance.imageCache.clearLiveImages();
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text('الكاش اتمسح')),
                              );
                            },
                          ),
                          Divider(height: 1, color: Colors.white.withValues(alpha: 0.08)),
                          ListTile(
                            leading: Icon(Icons.logout, color: Color(0xFFFB7185)),
                            title: Text('خروج', style: TextStyle(color: Color(0xFFFB7185))),
                            onTap: () async {
                              await context.read<AppState>().logout();
                              if (context.mounted) {
                                Navigator.of(context).popUntil((r) => r.isFirst);
                              }
                            },
                          ),
                        ],
                      ),
                    ),
                    SizedBox(height: 18),
                    Padding(
                      padding: EdgeInsets.only(right: 6, bottom: 8),
                      child: Text('إشعارات المحادثات',
                          style: TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: kInk)),
                    ),
                    GlassPanel(
                      padding: EdgeInsets.symmetric(vertical: 4),
                      child: Column(
                        children: [
                          for (final c in app.chats) ...[
                            ListTile(
                              dense: true,
                              title: Text(c.title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(color: kInk, fontSize: 14)),
                              subtitle: Text(
                                c.muted ? 'مكتوم' : 'كل الرسايل',
                                style: TextStyle(color: kMuted, fontSize: 11.5),
                              ),
                              trailing: Switch(
                                value: !c.muted,
                                onChanged: (on) =>
                                    _setLevel(context, c.id, on ? 'all' : 'none'),
                              ),
                            ),
                            if (c != app.chats.last)
                              Divider(height: 1, color: Colors.white.withValues(alpha: 0.06)),
                          ],
                          if (app.chats.isEmpty)
                            Padding(
                              padding: EdgeInsets.all(16),
                              child: Text('مفيش محادثات', style: TextStyle(color: kMuted)),
                            ),
                        ],
                      ),
                    ),
                    SizedBox(height: 18),
                    Center(
                      child: Text('محادثات — كلاينت أندرويد',
                          style: TextStyle(fontSize: 11.5, color: kMuted)),
                    ),
                  ],
                ),
              ),
            ],
          );
    if (embedded) return content;
    return Scaffold(body: AuroraBackground(child: SafeArea(child: content)));
  }
}
