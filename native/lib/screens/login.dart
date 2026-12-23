import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../store.dart';
import '../theme.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, this.startRegister = false});

  final bool startRegister;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _user = TextEditingController();
  final _pass = TextEditingController();
  final _name = TextEditingController();
  final _email = TextEditingController();
  bool _hidden = true;
  late bool _register = widget.startRegister;
  String? _err;

  @override
  void dispose() {
    _user.dispose();
    _pass.dispose();
    _name.dispose();
    _email.dispose();
    super.dispose();
  }

  String? _validate() {
    final username = _user.text.trim().toLowerCase();
    if (!RegExp(r'^[a-z0-9_.]{3,32}$').hasMatch(username)) {
      return 'اسم المستخدم لازم ٣ حروف على الأقل وبحروف إنجليزي وأرقام بس';
    }
    if (_pass.text.length < 6) return 'الباسورد لازم ٦ حروف على الأقل';
    final email = _email.text.trim();
    if (_register && email.isNotEmpty && !RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]{2,}$').hasMatch(email)) {
      return 'البريد الإلكتروني مش صحيح';
    }
    return null;
  }

  Future<void> _submit() async {
    final app = context.read<AppState>();
    final problem = _validate();
    if (problem != null) {
      setState(() => _err = problem);
      return;
    }
    setState(() => _err = null);
    try {
      if (_register) {
        await app.register(
          username: _user.text.trim().toLowerCase(),
          password: _pass.text,
          name: _name.text.trim(),
          email: _email.text.trim(),
        );
      } else {
        await app.login(_user.text.trim().toLowerCase(), _pass.text);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _err = e.toString());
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
                  padding: EdgeInsets.fromLTRB(22, 24, 22, 20),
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
                              BoxShadow(
                                color: pal.brand.withValues(alpha: 0.55),
                                blurRadius: 26,
                                offset: Offset(0, 10),
                              ),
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
                      SizedBox(height: 14),
                      Container(
                        padding: EdgeInsets.all(5),
                        decoration: BoxDecoration(
                          color: pal.light ? Color(0xFFF3F0FF) : Colors.white.withValues(alpha: 0.06),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Row(
                          children: [
                            _tab('تسجيل الدخول', !_register, () => setState(() {
                                  _register = false;
                                  _err = null;
                                })),
                            _tab('حساب جديد', _register, () => setState(() {
                                  _register = true;
                                  _err = null;
                                })),
                          ],
                        ),
                      ),
                      SizedBox(height: 16),
                      TextField(
                        controller: _user,
                        style: TextStyle(color: pal.ink),
                        textDirection: TextDirection.ltr,
                        textInputAction: TextInputAction.next,
                        autofillHints: [AutofillHints.username],
                        decoration: glassInput(hint: 'اسم المستخدم — مثال: example_user'),
                      ),
                      if (_register) ...[
                        SizedBox(height: 12),
                        TextField(
                          controller: _name,
                          style: TextStyle(color: pal.ink),
                          autofillHints: [AutofillHints.name],
                          decoration: glassInput(hint: 'الاسم اللي هيظهر للناس'),
                        ),
                        SizedBox(height: 12),
                        TextField(
                          controller: _email,
                          style: TextStyle(color: pal.ink),
                          textDirection: TextDirection.ltr,
                          keyboardType: TextInputType.emailAddress,
                          autofillHints: [AutofillHints.email],
                          decoration: glassInput(hint: 'البريد الإلكتروني (اختياري)'),
                        ),
                      ],
                      SizedBox(height: 12),
                      TextField(
                        controller: _pass,
                        obscureText: _hidden,
                        style: TextStyle(color: pal.ink),
                        autofillHints: [
                          _register ? AutofillHints.newPassword : AutofillHints.password
                        ],
                        onSubmitted: (_) => _submit(),
                        decoration: glassInput(
                          hint: 'الباسورد — ٦ حروف على الأقل',
                          suffix: IconButton(
                            icon: Icon(
                              _hidden ? Icons.visibility_off : Icons.visibility,
                              color: pal.muted,
                              size: 20,
                            ),
                            onPressed: () => setState(() => _hidden = !_hidden),
                          ),
                        ),
                      ),
                      if (_err != null) ...[
                        SizedBox(height: 10),
                        Text(
                          _err!,
                          style: TextStyle(color: Color(0xFFD64545), fontSize: 12.5),
                        ),
                      ],
                      SizedBox(height: 18),
                      GradientButton(
                        label: _register ? 'إنشاء حساب' : 'دخول',
                        busy: app.busy,
                        onPressed: _submit,
                      ),
                      SizedBox(height: 10),
                      Center(
                        child: Text(
                          'مفيش تحقق ولا كود. اسم وباسورد وخلاص.',
                          style: TextStyle(fontSize: 11.5, color: pal.muted),
                        ),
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

  Widget _tab(String label, bool on, VoidCallback onTap) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            color: on ? (pal.light ? Colors.white : Colors.white.withValues(alpha: 0.14)) : Colors.transparent,
            borderRadius: BorderRadius.circular(11),
          ),
          alignment: Alignment.center,
          child: Text(
            label,
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: on ? pal.ink : pal.muted,
            ),
          ),
        ),
      ),
    );
  }
}
