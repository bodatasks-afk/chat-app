import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../models.dart';
import '../store.dart';
import '../theme.dart';
import 'chat.dart';
import 'crop.dart';

class ProfileScreen extends StatefulWidget {
  final AppUser user;
  const ProfileScreen({super.key, required this.user});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  late TextEditingController _name;
  late TextEditingController _bio;
  bool _saving = false;
  bool _busy = false;

  bool get _mine => context.read<AppState>().user?.id == widget.user.id;

  @override
  void initState() {
    super.initState();
    _name = TextEditingController(text: widget.user.name);
    _bio = TextEditingController(text: widget.user.bio ?? '');
  }

  @override
  void dispose() {
    _name.dispose();
    _bio.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final app = context.read<AppState>();
    setState(() => _saving = true);
    try {
      final updated = await app.api.updateProfile(
        name: _name.text.trim().isEmpty ? null : _name.text.trim(),
        bio: _bio.text.trim(),
      );
      app.user = updated;
      app.refresh();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('اتحفظ')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _changeAvatar() async {
    final app = context.read<AppState>();
    final picked = await ImagePicker().pickImage(
      source: ImageSource.gallery,
      imageQuality: 92,
      maxWidth: 1600,
      maxHeight: 1600,
    );
    if (picked == null || !mounted) return;
    final raw = await picked.readAsBytes();
    if (!mounted) return;
    final cropped = await Navigator.of(context).push<Uint8List>(
      MaterialPageRoute(builder: (_) => CropScreen(bytes: raw)),
    );
    if (cropped == null || !mounted) return;
    setState(() => _busy = true);
    try {
      final up = await app.api.uploadBytes(cropped, 'avatar.png');
      final url = (up['url'] ?? '').toString();
      if (url.isEmpty) throw Exception('رفع فاشل');
      final updated = await app.api.updateProfile(avatar: url);
      app.user = updated;
      app.refresh();
      if (mounted) setState(() {});
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('الصورة مش اترفعت: $e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _changePassword() async {
    final app = context.read<AppState>();
    final oldC = TextEditingController();
    final newC = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF141833),
        title: const Text('تغيير الباسورد', style: TextStyle(color: kInk)),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: oldC,
              obscureText: true,
              style: const TextStyle(color: kInk),
              decoration: glassInput(hint: 'الباسورد القديم'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: newC,
              obscureText: true,
              style: const TextStyle(color: kInk),
              decoration: glassInput(hint: 'الباسورد الجديد'),
            ),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('تغيير')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await app.api.changePassword(oldC.text, newC.text);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('الباسورد اتغير')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  Future<void> _message() async {
    final app = context.read<AppState>();
    setState(() => _busy = true);
    try {
      final chat = await app.api.openDirect(widget.user.id);
      if (!mounted) return;
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => ChatScreen(chat: chat)),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final user = _mine ? (app.user ?? widget.user) : widget.user;
    final online = app.online.contains(user.id);

    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    GlassIconButton(
                      icon: Icons.arrow_back_rounded,
                      onPressed: () => Navigator.of(context).maybePop(),
                    ),
                    const SizedBox(width: 10),
                    Text(
                      _mine ? 'بروفايلي' : 'البروفايل',
                      style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: kInk),
                    ),
                  ],
                ),
                const SizedBox(height: 18),
                GlassPanel(
                  padding: const EdgeInsets.fromLTRB(18, 22, 18, 18),
                  child: Column(
                    children: [
                      Stack(
                        alignment: Alignment.bottomLeft,
                        children: [
                          GradientAvatar(
                            label: user.name,
                            imageUrl: user.avatar == null ? null : app.api.mediaUrl(user.avatar!),
                            size: 96,
                            seed: 0,
                          ),
                          if (_mine)
                            Positioned(
                              left: 0,
                              bottom: 0,
                              child: GestureDetector(
                                onTap: _busy ? null : _changeAvatar,
                                child: Container(
                                  width: 32,
                                  height: 32,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: const Color(0xFF1B2050),
                                    border: Border.all(color: Colors.white24),
                                  ),
                                  child: _busy
                                      ? const Padding(
                                          padding: EdgeInsets.all(8),
                                          child: CircularProgressIndicator(strokeWidth: 2),
                                        )
                                      : const Icon(Icons.photo_camera, size: 17, color: kInk),
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      Text(
                        user.name,
                        textAlign: TextAlign.center,
                        style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: kInk),
                      ),
                      const SizedBox(height: 2),
                      Text('@${user.username}',
                          style: const TextStyle(fontSize: 13, color: kMuted)),
                      const SizedBox(height: 8),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Container(
                            width: 8,
                            height: 8,
                            decoration: BoxDecoration(
                              color: online ? const Color(0xFF34D399) : kMuted,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            online ? 'متصل دلوقتي' : 'مش متصل',
                            style: const TextStyle(fontSize: 12, color: kMuted),
                          ),
                        ],
                      ),
                      if ((user.bio ?? '').isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Text(
                          user.bio!,
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 13.5, color: kInk),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 14),
                if (_mine) ...[
                  GlassPanel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        const Text('تعديل البيانات',
                            style: TextStyle(fontWeight: FontWeight.w700, color: kInk)),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _name,
                          style: const TextStyle(color: kInk),
                          decoration: glassInput(hint: 'الاسم'),
                        ),
                        const SizedBox(height: 10),
                        TextField(
                          controller: _bio,
                          style: const TextStyle(color: kInk),
                          maxLength: 120,
                          decoration: glassInput(hint: 'نبذة قصيرة'),
                        ),
                        const SizedBox(height: 6),
                        GradientButton(
                          label: 'حفظ',
                          busy: _saving,
                          height: 46,
                          onPressed: _save,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  GlassPanel(
                    padding: EdgeInsets.zero,
                    child: Column(
                      children: [
                        ListTile(
                          leading: const Icon(Icons.lock_outline, color: kInk),
                          title: const Text('تغيير الباسورد', style: TextStyle(color: kInk)),
                          trailing: const Icon(Icons.chevron_left, color: kMuted),
                          onTap: _changePassword,
                        ),
                        Divider(height: 1, color: Colors.white.withValues(alpha: 0.08)),
                        ListTile(
                          leading: const Icon(Icons.logout, color: Color(0xFFFB7185)),
                          title: const Text('خروج', style: TextStyle(color: Color(0xFFFB7185))),
                          onTap: () async {
                            await context.read<AppState>().logout();
                            if (context.mounted) Navigator.of(context).popUntil((r) => r.isFirst);
                          },
                        ),
                      ],
                    ),
                  ),
                ] else ...[
                  GradientButton(
                    label: 'ابعت رسالة',
                    busy: _busy,
                    onPressed: _message,
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
