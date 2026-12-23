import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'chat.dart';

/// بحث عام: رسايل في كل المحادثات + مستخدمين — نفس /api/search اللي الموقع بيستخدمه.
class SearchScreen extends StatefulWidget {
  final int? chatId;
  final String? chatTitle;

  const SearchScreen({super.key, this.chatId, this.chatTitle});

  @override
  State<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends State<SearchScreen> {
  final _ctrl = TextEditingController();
  Timer? _debounce;
  bool _loading = false;
  String? _err;
  List<Map<String, dynamic>> _messages = [];
  List<AppUser> _users = [];

  @override
  void dispose() {
    _debounce?.cancel();
    _ctrl.dispose();
    super.dispose();
  }

  void _onChanged(String v) {
    _debounce?.cancel();
    if (v.trim().isEmpty) {
      setState(() {
        _messages = [];
        _users = [];
        _loading = false;
      });
      return;
    }
    _debounce = Timer(const Duration(milliseconds: 350), () => _run(v.trim()));
  }

  Future<void> _run(String q) async {
    final app = context.read<AppState>();
    setState(() {
      _loading = true;
      _err = null;
    });
    try {
      final Map<String, dynamic> d;
      if (widget.chatId != null) {
        d = await app.api.get('/api/chats/${widget.chatId}/messages', query: {'q': q});
        final list = (d['messages'] as List? ?? [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        if (!mounted) return;
        setState(() {
          _messages = list;
          _users = [];
        });
      } else {
        d = await app.api.get('/api/search', query: {'q': q});
        if (!mounted) return;
        setState(() {
          _messages = (d['messages'] as List? ?? [])
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();
          _users = (d['users'] as List? ?? [])
              .whereType<Map>()
              .map((e) => AppUser.fromJson(Map<String, dynamic>.from(e)))
              .toList();
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = '$e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openUser(AppState app, AppUser u) async {
    try {
      final d = await app.api.post('/api/chats', {
        'type': 'direct',
        'memberIds': [u.id],
      });
      final chat = Chat.fromJson(Map<String, dynamic>.from(d['chat'] as Map));
      if (!mounted) return;
      Navigator.of(context).push(
        MaterialPageRoute(builder: (_) => ChatScreen(chat: chat)),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _openMessage(AppState app, Map<String, dynamic> m) async {
    final chatId = (m['chatId'] as num?)?.toInt();
    if (chatId == null) return;
    final match = app.chats.where((c) => c.id == chatId).toList();
    if (match.isEmpty) {
      await app.loadChats();
      if (!mounted) return;
    }
    final list = app.chats.where((c) => c.id == chatId).toList();
    if (list.isEmpty) return;
    if (!mounted) return;
    Navigator.of(context).push(
      MaterialPageRoute(builder: (_) => ChatScreen(chat: list.first)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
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
                    Expanded(
                      child: TextField(
                        controller: _ctrl,
                        autofocus: true,
                        onChanged: _onChanged,
                        onSubmitted: (v) => _run(v.trim()),
                        style: TextStyle(color: kInk, fontSize: 14.5),
                        decoration: glassInput(
                          hint: widget.chatId == null ? 'دوّر على رسالة أو حد' : 'دوّر جوه المحادثة',
                          suffix: Icon(Icons.search, size: 20, color: Color(0xFF9A93C4)),
                        ),
                      ),
                    ),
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
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 20),
                  children: [
                    if (_users.isNotEmpty) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(4, 8, 4, 6),
                        child: Text('أشخاص',
                            style: TextStyle(
                                fontSize: 12.5, fontWeight: FontWeight.w700, color: kMuted)),
                      ),
                      ..._users.map((u) => ListTile(
                            dense: true,
                            leading: GradientAvatar(
                              label: u.name,
                              imageUrl: u.avatar == null ? null : app.api.mediaUrl(u.avatar!),
                              size: 38,
                              seed: u.id,
                            ),
                            title: Text(u.name, style: TextStyle(color: kInk, fontSize: 14)),
                            subtitle: u.username.isEmpty
                                ? null
                                : Text('@${u.username}',
                                    style: TextStyle(color: kMuted, fontSize: 12)),
                            onTap: () => _openUser(app, u),
                          )),
                    ],
                    if (_messages.isNotEmpty) ...[
                      Padding(
                        padding: const EdgeInsets.fromLTRB(4, 10, 4, 6),
                        child: Text('رسايل',
                            style: TextStyle(
                                fontSize: 12.5, fontWeight: FontWeight.w700, color: kMuted)),
                      ),
                      ..._messages.map((m) {
                        final sender = (m['sender'] is Map)
                            ? AppUser.fromJson(Map<String, dynamic>.from(m['sender'] as Map))
                            : null;
                        final title = (m['chatTitle'] ?? '').toString();
                        return ListTile(
                          dense: true,
                          leading: Icon(Icons.chat_bubble_outline_rounded, size: 18, color: kMuted),
                          title: Text(
                            (m['body'] ?? '').toString().isEmpty
                                ? 'مرفق'
                                : (m['body'] ?? '').toString(),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: kInk, fontSize: 13.5),
                          ),
                          subtitle: Text(
                            [if (title.isNotEmpty) title, if (sender != null) sender.name]
                                .join(' · '),
                            style: TextStyle(color: kMuted, fontSize: 11.5),
                          ),
                          onTap: () => _openMessage(app, m),
                        );
                      }),
                    ],
                    if (!_loading && _messages.isEmpty && _users.isEmpty && _ctrl.text.trim().isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 40),
                        child: Center(
                          child: Text('مفيش نتايج', style: TextStyle(color: kMuted)),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
