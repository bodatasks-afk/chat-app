import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../store.dart';
import '../theme.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _user = TextEditingController();
  final _pass = TextEditingController();
  bool _hidden = true;

  @override
  void dispose() {
    _user.dispose();
    _pass.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final app = context.read<AppState>();
    final u = _user.text.trim();
    final p = _pass.text;
    if (u.isEmpty || p.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('اكتب اسم المستخدم والباسورد')),
      );
      return;
    }
    try {
      await app.login(u, p);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 390),
                child: GlassPanel(
                  padding: const EdgeInsets.fromLTRB(22, 26, 22, 22),
                  radius: 26,
                  blur: 22,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Center(
                        child: Container(
                          width: 60,
                          height: 60,
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(18),
                            gradient: const LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: kBrandGradient,
                            ),
                            boxShadow: const [
                              BoxShadow(color: Color(0x8C7C5CFF), blurRadius: 26, offset: Offset(0, 10)),
                            ],
                          ),
                          child: const Icon(Icons.forum_rounded, size: 32, color: Colors.white),
                        ),
                      ),
                      const SizedBox(height: 14),
                      Center(
                        child: GradientText(
                          app.appName,
                          style: const TextStyle(fontSize: 25, fontWeight: FontWeight.w800),
                        ),
                      ),
                      const SizedBox(height: 4),
                      const Center(
                        child: Text(
                          'سجل دخول بحسابك',
                          style: TextStyle(color: kMuted, fontSize: 13.5),
                        ),
                      ),
                      const SizedBox(height: 24),
                      TextField(
                        controller: _user,
                        textInputAction: TextInputAction.next,
                        style: const TextStyle(color: kInk),
                        autofillHints: const [AutofillHints.username],
                        decoration: glassInput(hint: 'اسم المستخدم'),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _pass,
                        obscureText: _hidden,
                        style: const TextStyle(color: kInk),
                        autofillHints: const [AutofillHints.password],
                        onSubmitted: (_) => _submit(),
                        decoration: glassInput(
                          hint: 'الباسورد',
                          suffix: IconButton(
                            icon: Icon(
                              _hidden ? Icons.visibility_off : Icons.visibility,
                              color: const Color(0xFF9A93C4),
                              size: 20,
                            ),
                            onPressed: () => setState(() => _hidden = !_hidden),
                          ),
                        ),
                      ),
                      const SizedBox(height: 22),
                      GradientButton(
                        label: 'دخول',
                        busy: app.busy,
                        onPressed: _submit,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
