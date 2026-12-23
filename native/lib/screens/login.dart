import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../store.dart';
import '../theme.dart';

class LoginScreen extends StatefulWidget {
  LoginScreen({super.key});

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
        SnackBar(content: Text('اكتب اسم المستخدم والباسورد')),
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
              padding: EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: BoxConstraints(maxWidth: 390),
                child: GlassPanel(
                  padding: EdgeInsets.fromLTRB(22, 26, 22, 22),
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
                            gradient: LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: kBrandGradient,
                            ),
                            boxShadow: [
                              BoxShadow(color: Color(0x8C7C5CFF), blurRadius: 26, offset: Offset(0, 10)),
                            ],
                          ),
                          child: Icon(Icons.forum_rounded, size: 32, color: Colors.white),
                        ),
                      ),
                      SizedBox(height: 14),
                      Center(
                        child: GradientText(
                          app.appName,
                          style: TextStyle(fontSize: 25, fontWeight: FontWeight.w800),
                        ),
                      ),
                      SizedBox(height: 4),
                      Center(
                        child: Text(
                          'سجل دخول بحسابك',
                          style: TextStyle(color: kMuted, fontSize: 13.5),
                        ),
                      ),
                      SizedBox(height: 24),
                      TextField(
                        controller: _user,
                        textInputAction: TextInputAction.next,
                        style: TextStyle(color: kInk),
                        autofillHints: [AutofillHints.username],
                        decoration: glassInput(hint: 'اسم المستخدم'),
                      ),
                      SizedBox(height: 12),
                      TextField(
                        controller: _pass,
                        obscureText: _hidden,
                        style: TextStyle(color: kInk),
                        autofillHints: [AutofillHints.password],
                        onSubmitted: (_) => _submit(),
                        decoration: glassInput(
                          hint: 'الباسورد',
                          suffix: IconButton(
                            icon: Icon(
                              _hidden ? Icons.visibility_off : Icons.visibility,
                              color: Color(0xFF9A93C4),
                              size: 20,
                            ),
                            onPressed: () => setState(() => _hidden = !_hidden),
                          ),
                        ),
                      ),
                      SizedBox(height: 22),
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
