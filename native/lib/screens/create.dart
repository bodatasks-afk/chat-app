import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'chat.dart';

class CreateTab extends StatefulWidget {
  const CreateTab({super.key});

  @override
  State<CreateTab> createState() => _CreateTabState();
}

class _CreateTabState extends State<CreateTab> {
  List<AppUser> _users = [];
  bool _loading = false;
  String _q = '';
  final Set<int> _picked = {};
  final TextEditingController _title = TextEditingController();
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final list = await context.read<AppState>().api.users(q: _q);
      if (mounted) setState(() => _users = list);
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _startDirect(AppUser u) async {
    setState(() => _busy = true);
    try {
      final chat = await context.read<AppState>().api.openDirect(u.id);
      if (!mounted) return;
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(chat: chat)));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _startGroup() async {
    if (_picked.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اختار عضو واحد على الأقل')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final title = _title.text.trim().isEmpty ? 'جروب جديد' : _title.text.trim();
      final chat = await context.read<AppState>().api.createGroup(title, _picked.toList());
      if (!mounted) return;
      setState(() {
        _picked.clear();
        _title.clear();
      });
      Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(chat: chat)));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 22, 16, 10),
          child: Align(
            alignment: Alignment.centerRight,
            child: GradientText('إنشاء',
                style: const TextStyle(
                    fontSize: 26,
                    height: 1.35,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.6)),
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: TextField(
            style: TextStyle(color: pal.ink, fontSize: 14),
            onChanged: (v) {
              setState(() => _q = v);
              _load();
            },
            decoration: glassInput(
              hint: 'ابحث عن شخص',
              suffix: Icon(Icons.search, size: 20, color: pal.muted),
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _title,
                  style: TextStyle(color: pal.ink, fontSize: 14),
                  decoration: glassInput(hint: 'اسم الجروب'),
                ),
              ),
              const SizedBox(width: 8),
              SizedBox(
                width: 110,
                child: GradientButton(
                  label: _picked.isEmpty ? 'جروب' : 'جروب (${_picked.length})',
                  height: 46,
                  busy: _busy,
                  onPressed: _startGroup,
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 16),
                  itemCount: _users.length,
                  itemBuilder: (context, i) {
                    final u = _users[i];
                    final picked = _picked.contains(u.id);
                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      decoration: glassDecoration(),
                      child: ListTile(
                        onTap: () => _startDirect(u),
                        leading: GradientAvatar(label: u.name, size: 42, seed: i),
                        title: Text(u.name, style: TextStyle(color: pal.ink, fontSize: 14.5)),
                        subtitle: Text('@${u.username}',
                            textDirection: TextDirection.ltr,
                            style: TextStyle(color: pal.muted, fontSize: 11.5)),
                        trailing: IconButton(
                          icon: Icon(
                            picked ? Icons.check_circle : Icons.add_circle_outline,
                            color: picked ? pal.brand : pal.muted,
                          ),
                          onPressed: () => setState(() {
                            if (picked) {
                              _picked.remove(u.id);
                            } else {
                              _picked.add(u.id);
                            }
                          }),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}
