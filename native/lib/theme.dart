import 'package:flutter/material.dart';

const Color kInk = Color(0xFF0B0F2E);
const Color kCard = Color(0xFF151A3D);
const Color kAccent = Color(0xFF4F7CFF);
const Color kMine = Color(0xFF2B3A8F);

ThemeData buildTheme() {
  final base = ColorScheme.fromSeed(
    seedColor: kAccent,
    brightness: Brightness.dark,
    surface: kInk,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: base.copyWith(surface: kInk),
    scaffoldBackgroundColor: kInk,
    appBarTheme: const AppBarTheme(
      backgroundColor: kCard,
      foregroundColor: Colors.white,
      elevation: 0,
      centerTitle: false,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: kCard,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide.none,
      ),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}
