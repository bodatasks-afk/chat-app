import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';

import 'models.dart';
import 'theme.dart';

class ChatImage extends StatelessWidget {
  final MessageFile file;
  final String url;
  const ChatImage({super.key, required this.file, required this.url});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => _open(context),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: Image.network(
          url,
          width: 220,
          fit: BoxFit.cover,
          loadingBuilder: (context, child, progress) {
            if (progress == null) return child;
            return Container(
              width: 220,
              height: 150,
              color: const Color(0x1AFFFFFF),
              alignment: Alignment.center,
              child: const SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            );
          },
          errorBuilder: (context, error, stack) => Container(
            width: 220,
            height: 120,
            color: const Color(0x1AFFFFFF),
            alignment: Alignment.center,
            child: const Icon(Icons.broken_image_outlined, color: Colors.white38),
          ),
        ),
      ),
    );
  }

  void _open(BuildContext context) {
    Navigator.of(context).push(
      MaterialPageRoute(
        builder: (_) => Scaffold(
          backgroundColor: Colors.black,
          appBar: AppBar(backgroundColor: Colors.black),
          body: Center(child: InteractiveViewer(child: Image.network(url))),
        ),
      ),
    );
  }
}

class ChatVideo extends StatefulWidget {
  final String url;
  const ChatVideo({super.key, required this.url});

  @override
  State<ChatVideo> createState() => _ChatVideoState();
}

class _ChatVideoState extends State<ChatVideo> {
  VideoPlayerController? _c;
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    final c = VideoPlayerController.networkUrl(Uri.parse(widget.url));
    _c = c;
    c.initialize().then((_) {
      if (!mounted) return;
      setState(() => _ready = true);
    }).catchError((_) {});
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    if (c == null || !_ready) {
      return Container(
        width: 220,
        height: 140,
        decoration: BoxDecoration(color: const Color(0x1AFFFFFF), borderRadius: BorderRadius.circular(12)),
        alignment: Alignment.center,
        child: const SizedBox(
          width: 22,
          height: 22,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      );
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: SizedBox(
        width: 220,
        child: AspectRatio(
          aspectRatio: c.value.aspectRatio == 0 ? 16 / 9 : c.value.aspectRatio,
          child: Stack(
            alignment: Alignment.center,
            children: [
              VideoPlayer(c),
              if (!c.value.isPlaying)
                GestureDetector(
                  onTap: () {
                    c.play();
                    setState(() {});
                  },
                  child: Container(
                    width: 48,
                    height: 48,
                    decoration: const BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
                    child: const Icon(Icons.play_arrow_rounded, size: 30),
                  ),
                )
              else
                Positioned(
                  bottom: 4,
                  left: 4,
                  child: IconButton(
                    icon: const Icon(Icons.pause_circle_filled, size: 28, color: Colors.white70),
                    onPressed: () {
                      c.pause();
                      setState(() {});
                    },
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class ChatAudio extends StatefulWidget {
  final String url;
  const ChatAudio({super.key, required this.url});

  @override
  State<ChatAudio> createState() => _ChatAudioState();
}

class _ChatAudioState extends State<ChatAudio> {
  VideoPlayerController? _c;

  @override
  void initState() {
    final c = VideoPlayerController.networkUrl(Uri.parse(widget.url));
    _c = c;
    c.initialize().then((_) {
      if (mounted) setState(() {});
    }).catchError((_) {});
    super.initState();
  }

  @override
  void dispose() {
    _c?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _c;
    final playing = c != null && c.value.isPlaying;
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton(
          icon: Icon(playing ? Icons.pause_circle_filled : Icons.play_circle_fill, size: 34),
          onPressed: () {
            if (c == null) return;
            if (playing) {
              c.pause();
            } else {
              c.play();
            }
            setState(() {});
          },
        ),
        const Text('رسالة صوتية', style: TextStyle(fontSize: 13.5)),
      ],
    );
  }
}

class ChatFileTile extends StatelessWidget {
  final MessageFile file;
  const ChatFileTile({super.key, required this.file});

  String get _size {
    final s = file.size;
    if (s == null || s <= 0) return '';
    if (s < 1024) return '$s بايت';
    if (s < 1024 * 1024) return '${(s / 1024).round()} كيلو';
    return '${(s / (1024 * 1024)).toStringAsFixed(1)} ميجا';
  }

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.insert_drive_file_outlined, size: 30),
        const SizedBox(width: 8),
        Flexible(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                file.name ?? 'ملف',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 13.5),
              ),
              Text(_size, style: const TextStyle(fontSize: 11, color: Colors.white54)),
            ],
          ),
        ),
      ],
    );
  }
}
