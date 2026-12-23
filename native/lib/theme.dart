import 'dart:ui';

import 'package:flutter/material.dart';

/// هوية الموقع: Mesh Aurora Pro. القيم مأخوذة من public/app.css
/// (skin "d" للوضعين الليلي والنهاري)، ولون البراند بييجي من إعدادات الأدمن
/// في الموقع (publicConfig().brand) مش ثابت في الكود.

const double kRadius = 22;

/// اللون الأساسي الافتراضي لو الموقع مرجّعش براند.
const Color kBrandFallback = Color(0xFF7C5CFF);

/// لوحة الألوان الحالية — بتتغير من AppState حسب الوضع والبراند.
class AppPalette {
  final bool light;
  final Color brand;
  final Color ink;
  final Color muted;
  final List<Color> bg;
  final List<double> bgStops;
  final List<Color> glow;
  final List<Color> titleGradient;
  final List<Color> glass;
  final Color glassBorder;
  final List<Color> bubbleIn;
  final List<Color> bubbleOut;
  final Color outInk;
  final Color headerBg;
  final Color composerBg;

  const AppPalette({
    required this.light,
    required this.brand,
    required this.ink,
    required this.muted,
    required this.bg,
    required this.bgStops,
    required this.glow,
    required this.titleGradient,
    required this.glass,
    required this.glassBorder,
    required this.bubbleIn,
    required this.bubbleOut,
    required this.outInk,
    required this.headerBg,
    required this.composerBg,
  });

  factory AppPalette.dark(Color brand) {
    return AppPalette(
      light: false,
      brand: brand,
      ink: const Color(0xFFF7F5FF),
      muted: const Color(0xFFB0A9D4),
      bg: const [Color(0xFF0A0E27), Color(0xFF120C2E), Color(0xFF061826)],
      bgStops: const [0, 0.45, 1],
      glow: const [
        Color(0x8C7C5CFF),
        Color(0x61EC4899),
        Color(0x5922D3EE),
        Color(0x523B82F6),
      ],
      titleGradient: const [Color(0xFFFFFFFF), Color(0xFFC7D2FE), Color(0xFF67E8F9)],
      glass: const [Color(0x21FFFFFF), Color(0x0DFFFFFF), Color(0x14FFFFFF)],
      glassBorder: const Color(0x24FFFFFF),
      bubbleIn: const [Color(0x26FFFFFF), Color(0x0FFFFFFF)],
      bubbleOut: const [Color(0xFF8B5CF6), Color(0xFF6366F1), Color(0xFF22D3EE)],
      outInk: Colors.white,
      headerBg: const Color(0x8C0A0E27),
      composerBg: const Color(0x9E0A0E27),
    );
  }

  factory AppPalette.light(Color brand) {
    return AppPalette(
      light: true,
      brand: brand,
      ink: const Color(0xFF1E1638),
      muted: const Color(0xFF6B6383),
      bg: const [Color(0xFFF6F4FF), Color(0xFFFDF3FB), Color(0xFFEEF9FF)],
      bgStops: const [0, 0.45, 1],
      glow: const [
        Color(0x8CA78BFA),
        Color(0x6BF472B6),
        Color(0x6638BDF8),
        Color(0x59818CF8),
      ],
      titleGradient: const [Color(0xFF2A1A5E), Color(0xFF6D28D9), Color(0xFF0891B2)],
      glass: const [Color(0xFFFFFFFF), Color(0xFFFBF8FF), Color(0xFFF3F6FF)],
      glassBorder: const Color(0x1F7C5CFF),
      bubbleIn: const [Color(0xFFFFFFFF), Color(0xFFF7F4FF)],
      bubbleOut: const [Color(0xFF8B5CF6), Color(0xFF6366F1), Color(0xFF22D3EE)],
      outInk: Colors.white,
      headerBg: const Color(0xB8FFFFFF),
      composerBg: const Color(0xF0FFFFFF),
    );
  }
}

/// اللوحة النشطة — AppState بيحدّثها ويبلّغ الواجهة.
AppPalette pal = AppPalette.dark(kBrandFallback);

void applyPalette(AppPalette p) {
  pal = p;
}

/// أسماء مختصرة بتستخدمها الشاشات.
Color get kInk => pal.ink;
Color get kMuted => pal.muted;
Color get kBrand => pal.brand;
List<Color> get kBrandGradient => pal.bubbleOut;
List<Color> get kTitleGradient => pal.titleGradient;

ThemeData buildTheme() {
  final base = ColorScheme.fromSeed(
    seedColor: pal.brand,
    brightness: pal.light ? Brightness.light : Brightness.dark,
  ).copyWith(
    primary: pal.brand,
    surface: pal.bg.first,
    onSurface: pal.ink,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: base,
    fontFamily: 'Cairo',
    scaffoldBackgroundColor: Colors.transparent,
    canvasColor: Colors.transparent,
    textTheme: TextTheme().apply(bodyColor: pal.ink, displayColor: pal.ink),
    appBarTheme: AppBarTheme(
      backgroundColor: Colors.transparent,
      elevation: 0,
      centerTitle: false,
      foregroundColor: pal.ink,
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: pal.brand),
  );
}

/// خلفية Mesh Aurora: تدرّج أساسي + أربع هالات.
class AuroraBackground extends StatelessWidget {
  final Widget child;
  const AuroraBackground({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: pal.bg,
          stops: pal.bgStops,
        ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          _glow(const Alignment(0.7, -1), pal.glow[0]),
          _glow(const Alignment(-0.8, -0.84), pal.glow[1]),
          _glow(const Alignment(0, 1.1), pal.glow[2]),
          _glow(const Alignment(0.9, 0.7), pal.glow[3]),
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
      colors: pal.glass,
      stops: const [0, 0.55, 1],
    ),
    borderRadius: BorderRadius.circular(radius),
    border: Border.all(color: pal.glassBorder),
    boxShadow: pal.light
        ? const [BoxShadow(color: Color(0x1A5B21B6), blurRadius: 28, offset: Offset(0, 12))]
        : const [BoxShadow(color: Color(0x7303061A), blurRadius: 34, offset: Offset(0, 14))],
  );
}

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
    final b = pal.brand;
    switch (seed % 3) {
      case 1:
        return [const Color(0xFFFB7185), const Color(0xFFF472B6), b];
      case 2:
        return [const Color(0xFF34D399), const Color(0xFF22D3EE), const Color(0xFF3B82F6)];
      default:
        return [const Color(0xFFA78BFA), b, const Color(0xFF22D3EE)];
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
        boxShadow: [
          BoxShadow(
            color: pal.brand.withValues(alpha: 0.45),
            blurRadius: 22,
            offset: const Offset(0, 10),
          ),
        ],
        image: imageUrl != null
            ? DecorationImage(
                image: ResizeImage(
                  NetworkImage(imageUrl!),
                  width: (size * 3).round(),
                ),
                fit: BoxFit.cover,
              )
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
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: kBrandGradient,
            stops: const [0, 0.5, 1],
          ),
          borderRadius: BorderRadius.circular(16),
          boxShadow: [
            BoxShadow(
              color: pal.brand.withValues(alpha: 0.5),
              blurRadius: 28,
              offset: const Offset(0, 12),
            ),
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
          colors: [Color(0xFFFB7185), Color(0xFF8B5CF6)],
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
  final List<Color>? colors;
  const GradientText(this.text, {super.key, required this.style, this.colors});

  @override
  Widget build(BuildContext context) {
    return ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (bounds) => LinearGradient(
        begin: Alignment.centerLeft,
        end: Alignment.centerRight,
        colors: colors ?? pal.titleGradient,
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
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: pal.light
              ? const [Color(0xFFFFFFFF), Color(0xFFF4F0FF)]
              : const [Color(0x29FFFFFF), Color(0x0DFFFFFF)],
        ),
        border: Border.all(color: pal.glassBorder),
      ),
      child: Material(
        color: Colors.transparent,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onPressed,
          child: Icon(icon, size: size * 0.45, color: pal.light ? const Color(0xFF4C1D95) : const Color(0xFFE9E6FF)),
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
    hintStyle: TextStyle(color: pal.light ? const Color(0xFF8B84A3) : const Color(0xFF9A93C4), fontSize: 14),
    suffixIcon: suffix,
    filled: true,
    fillColor: pal.light ? Colors.white : Colors.white.withValues(alpha: 0.08),
    contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    border: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: pal.glassBorder),
    ),
    enabledBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: pal.glassBorder),
    ),
    focusedBorder: OutlineInputBorder(
      borderRadius: BorderRadius.circular(18),
      borderSide: BorderSide(color: pal.brand, width: 1.4),
    ),
  );
}
