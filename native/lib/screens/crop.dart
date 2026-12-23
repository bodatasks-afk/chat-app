import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import '../theme.dart';

/// قص الصورة لمربع قبل الرفع — نفس فكرة خطوة القص في الموقع.
class CropScreen extends StatefulWidget {
  final Uint8List bytes;
  const CropScreen({super.key, required this.bytes});

  @override
  State<CropScreen> createState() => _CropScreenState();
}

class _CropScreenState extends State<CropScreen> {
  final GlobalKey _boundaryKey = GlobalKey();
  final TransformationController _controller = TransformationController();
  bool _working = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _confirm() async {
    setState(() => _working = true);
    try {
      final boundary =
          _boundaryKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
      final image = await boundary.toImage(pixelRatio: 2.5);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      if (data == null) throw Exception('الصورة مش اتقصت');
      if (!mounted) return;
      Navigator.of(context).pop<Uint8List>(data.buffer.asUint8List());
    } catch (e) {
      if (!mounted) return;
      setState(() => _working = false);
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final side = MediaQuery.of(context).size.width;
    return Scaffold(
      backgroundColor: const Color(0xFF06081A),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 6, 8, 10),
              child: Row(
                children: [
                  TextButton(
                    onPressed: () => Navigator.of(context).pop<Uint8List>(null),
                    child: const Text('إلغاء', style: TextStyle(color: kMuted)),
                  ),
                  const Spacer(),
                  const Text('ظبط الصورة',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: kInk)),
                  const Spacer(),
                  TextButton(
                    onPressed: _working ? null : _confirm,
                    child: const Text('تم', style: TextStyle(color: Color(0xFFC4B5FD))),
                  ),
                ],
              ),
            ),
            Expanded(
              child: Center(
                child: RepaintBoundary(
                  key: _boundaryKey,
                  child: SizedBox(
                    width: side,
                    height: side,
                    child: ClipRect(
                      child: InteractiveViewer(
                        transformationController: _controller,
                        minScale: 0.8,
                        maxScale: 4,
                        child: SizedBox(
                          width: side,
                          height: side,
                          child: Image.memory(widget.bytes, fit: BoxFit.cover),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            const Padding(
              padding: EdgeInsets.all(14),
              child: Text(
                'اسحب وقرّب الصورة جوه المربع',
                style: TextStyle(fontSize: 12.5, color: kMuted),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
