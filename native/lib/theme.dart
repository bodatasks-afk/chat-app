import 'dart:ui';

import 'package:flutter/material.dart';

/// هوية الموقع: Mesh Aurora Pro (من public/app.css، skin "d"، الوضع الليلي).
const Color kBrand = Color(0xFF7C5CFF);
const Color kInk = Color(0xFFF7F5FF);
const Color kMuted = Color(0xFFB0A9D4);
const Color kViolet = Color(0xFF8B5CF6);
const Color kIndigo = Color(0xFF6366F1);
const Color kCyan = Color(0xFF22D3EE);
const Color kPink = Color(0xFFFB7185);
const double kRadius = 22;

const List<Color> kBrandGradient = [kViolet, kIndigo, kCyan];
const List<Color> kTitleGradient = [Color(0xFFFFFFFF), Color(0xFFC7D2FE), Color(0xFF67E8F9)];

ThemeData buildTheme() {
  final base = ColorScheme.fromSeed(
    seedColor: kBrand,
    brightness: Brightness.dark,
  ).copyWith(
    primary: kBrand,
    surface: const Color(0xFF0A0E27),
    onSurface: kInk,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: base,
    fontFamily: 'Cairo',
    scaffoldBackgroundColor: Colors.transparent,
    canvasColor: Colors.transparent,
    textTheme: const TextTheme().apply(bodyColor: kInk, displayColor: kInk),
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.transparent,
      elevation: 0,
      centerTitle: false,
      foregroundColor: kInk,
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: kCyan),
  );
}

/// خلفية Mesh Aurora: تدرّج أساسي + أربع هالات (نفس قيم الموقع).
class AuroraBackground extends StatelessWidget {
  final Widget child;
  const AuroraBackground({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF0A0E27), Color(0xFF120C2E), Color(0xFF061826)],
          stops: [0, 0.45, 1],
        ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          _glow(const Alignment(0.7, -1), const Color(0x8C7C5CFF)),
          _glow(const Alignment(-0.8, -0.84), const Color(0x61EC4899)),
          _glow(const Alignment(0, 1.1), const Color(0x5922D3EE)),
          _glow(const Alignment(0.9, 0.7), const Color(0x523B82F6)),
          child,
        ],
      ),
    );
  }

  Widget _glow(Alignment center, Color color) {
    return IgnorePointer(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(
            center: center,
            radius: 1.05,
            colors: [color, color.withValues(alpha: 0)],
            stops: const [0, 0.62],
          ),
        ),
      ),
    );
  }
}

/// سطح زجاجي (glass panel) بنفس تدرّج الموقع.
BoxDecoration glassDecoration({
  double radius = kRadius,
  double border = 0.14,
  bool strong = false,
}) {
  return BoxDecoration(
    gradient: LinearGradient(
      begin: Alignment.topLeft,
      end: Alignment.bottomRight,
      colors: strong
          ? [const Color(0x26FFFFFF), const Color(0x0DFFFFFF), const Color(0x1AFFFFFF)]
          : [const Color(0x21FFFFFF), const Color(0x0DFFFFFF), const Color(0x14FFFFFF)],
      stops: const [0, 0.55, 1],
    ),
    borderRadius: BorderRadius.circular(radius),
    border: Border.all(color: Colors.white.withValues(alpha: border)),
    boxShadow: const [
      BoxShadow(color: Color(0x7303061A), blurRadius: 34, offset: Offset(0, 14)),
    ],
  );
}

/// سطح زجاجي مع ضبابية حقيقية.
class GlassPanel extends StatelessWidget {
  final Widget child;
  final EdgeInsets padding;
  final double radius;
  final double blur;
  const GlassPanel({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.radius = kRadius,
    this.blur = 18,
  });

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(radius),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: blur, sigmaY: blur),
        child: Container(
          padding: padding,
          decoration: glassDecoration(radius: radius),
          child: child,
        ),
      ),
    );
  }
}

/// أفاتار بتدرّج الموقع (بيتغير لونه بترتيب الصف زي الويب).
class GradientAvatar extends StatelessWidget {
  final String label;
  final String? imageUrl;
  final double size;
  final int seed;
  const GradientAvatar({
    super.key,
    required this.label,
    this.imageUrl,
    this.size = 44,
    this.seed = 0,
  });

  List<Color> get _colors {
    switch (seed % 3) {
      case 1:
        return const [Color(0xFFFB7185), Color(0xFFF472B6), Color(0xFFA78BFA)];
      case 2:
        return const [Color(0xFF34D399), Color(0xFF22D3EE), Color(0xFF3B82F6)];
      default:
        return const [Color(0xFFA78BFA), Color(0xFF7C5CFF), Color(0xFF22D3EE)];
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: _colors,
        ),
        boxShadow: const [
          BoxShadow(color: Color(0x737C5CFF), blurRadius: 22, offset: Offset(0, 10)),
        ],
        image: imageUrl != null
            ? DecorationImage(image: NetworkImage(imageUrl!), fit: BoxFit.cover)
            : null,
      ),
      alignment: Alignment.center,
      child: imageUrl != null
          ? null
          : Text(
              label.trim().isEmpty ? '?' : label.trim().substring(0, 1),
              style: TextStyle(
                fontSize: size * 0.42,
                fontWeight: FontWeight.w700,
                color: Colors.white,
              ),
            ),
    );
  }
}

/// زر رئيسي بتدرّج الهوية.
class GradientButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final bool busy;
  final double height;
  const GradientButton({
    super.key,
    required this.label,
    this.onPressed,
    this.busy = false,
    this.height = 50,
  });

  @override
  Widget build(BuildContext context) {
    return Opacity(
      opacity: onPressed == null ? 0.55 : 1,
      child: Container(
        height: height,
        decoration: BoxDecoration(
          gradient: const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: kBrandGradient,
            stops: [0, 0.5, 1],
          ),
          borderRadius: BorderRadius.circular(16),
          boxShadow: const [
            BoxShadow(color: Color(0x8C6366F1), blurRadius: 28, offset: Offset(0, 12)),
          ],
        ),
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: busy ? null : onPressed,
            child: Center(
              child: busy
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : Text(
                      label,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: Colors.white,
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// شارة الرسائل غير المقروءة.
class UnreadBadge extends StatelessWidget {
  final int count;
  const UnreadBadge({super.key, required this.count});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      constraints: const BoxConstraints(minWidth: 20, minHeight: 20),
      alignment: Alignment.center,
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [kPink, kViolet],
        ),
        borderRadius: BorderRadius.circular(10),
        boxShadow: const [
          BoxShadow(color: Color(0x80EC4899), blurRadius: 16, offset: Offset(0, 6)),
        ],
      ),
      child: Text(
        count > 99 ? '99+' : '$count',
        style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Colors.white),
      ),
    );
  }
}

/// نص بتدرّج الهوية.
class GradientText extends StatelessWidget {
  final String text;
  final TextStyle style;
  final List<Color> colors;
  const GradientText(
    this.text, {
    super.key,
    required this.style,
    this.colors = kTitleGradient,
  });

  @override
  Widget build(BuildContext context) {
    return ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (bounds) => LinearGradient(
        begin: Alignment.centerLeft,
        end: Alignment.centerRight,
        colors: colors,
        stops: const [0, 0.45, 1],
      ).createShader(bounds),
      child: Text(text, style: style.copyWith(color: Colors.white)),
    );
  }
}

/// زر دائري زجاجي.
class GlassIconButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback? onPressed;
  final String? tooltip;
  final double size;
  const GlassIconButton({
    super.key,
    required this.icon,
    this.onPressed,
    this.tooltip,
    this.size = 40,
  });

  @override
  Widget build(BuildContext context) {
    final button = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0x29FFFFFF), Color(0x0DFFFFFF)],
        ),
        border: Border.all(color: const Color(0x2EFFFFFF)),
      ),
      child: Material(
        color: Colors.transparent,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onPressed,
          child: Icon(icon, size: size * 0.45, color: const Color(0xFFE9E6FF)),
        ),
      ),
    );
    if (tooltip == null) return button;
    return Tooltip(message: tooltip!, child: button);
  }
}

/// حقل إدخال زجاجي.
InputDecoration glassInput({String? hint, Widget? suffix}) {
  return InputDecoration(
    hintText: hint,
    hintStyle: const TextStyle(color: Color(0xFF9A93C4), fontSize: 14),
    suffixIcon: suffix,
    filled: true,
    fillColor: Colors.white.withValues(alpha: 0.08),
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: Colors.white.withValues(alpha: 0.16)),
    ),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: Colors.white.withValues(alpha: 0.16)),
    ),
    focusedBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: const BorderSide(color: kBrand, width: 1.4),
    ),
  );
}
