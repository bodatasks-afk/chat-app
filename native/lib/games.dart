import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'store.dart';
import 'theme.dart';

/// كارت اللعبة جوه المحادثة.
class GameCard extends StatelessWidget {
  final int gameId;
  final bool mine;
  const GameCard({super.key, required this.gameId, this.mine = false});

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final g = app.games[gameId];
    final kind = (g?['kind'] ?? 'xo').toString();
    final status = ((g?['state'] as Map?)?['status'] ?? '').toString();
    final title = kind == 'xo' ? 'تيك تاك تو' : 'ستوب';
    final icon = kind == 'xo' ? Icons.grid_3x3_rounded : Icons.timer_outlined;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 18, color: Colors.white),
            const SizedBox(width: 6),
            Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          ],
        ),
        const SizedBox(height: 2),
        Text(
          _statusLabel(status),
          style: TextStyle(fontSize: 11.5, color: Colors.white.withValues(alpha: 0.75)),
        ),
        const SizedBox(height: 8),
        GestureDetector(
          onTap: () => Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => GameScreen(gameId: gameId)),
          ),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.18),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Text('افتح اللعبة', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700)),
          ),
        ),
      ],
    );
  }

  String _statusLabel(String s) {
    switch (s) {
      case 'waiting':
        return 'مستنية لاعب تاني';
      case 'playing':
        return 'شغالة';
      case 'answering':
        return 'وقت الإجابات';
      case 'review':
        return 'مراجعة الإجابات';
      case 'scoring':
        return 'النتيجة';
      case 'won':
        return 'خلصت';
      case 'draw':
        return 'تعادل';
      case 'done':
        return 'خلصت';
      default:
        return 'لعبة';
    }
  }
}

class GameScreen extends StatefulWidget {
  final int gameId;
  const GameScreen({super.key, required this.gameId});

  @override
  State<GameScreen> createState() => _GameScreenState();
}

class _GameScreenState extends State<GameScreen> {
  Timer? _tick;
  bool _busy = false;
  final Map<String, TextEditingController> _answers = {};
  final Map<String, bool> _marks = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      try {
        await context.read<AppState>().loadGame(widget.gameId);
      } catch (_) {}
    });
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick?.cancel();
    for (final c in _answers.values) {
      c.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> get _state {
    final g = context.read<AppState>().games[widget.gameId];
    final st = g?['state'];
    return st is Map ? Map<String, dynamic>.from(st) : <String, dynamic>{};
  }

  int get _me => context.read<AppState>().user?.id ?? 0;

  bool get _joined {
    final players = (_state['players'] as List?) ?? const [];
    return players.any((p) => p is Map && (p['id'] as num?)?.toInt() == _me);
  }

  Future<void> _run(Future<Map<String, dynamic>> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _clock(int endsAt) {
    if (endsAt <= 0) return '';
    final left = endsAt - DateTime.now().millisecondsSinceEpoch;
    if (left <= 0) return '00:00';
    final s = (left / 1000).floor();
    return '${(s ~/ 60).toString().padLeft(2, '0')}:${(s % 60).toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final app = context.watch<AppState>();
    final g = app.games[widget.gameId];
    final kind = (g?['kind'] ?? 'xo').toString();
    final st = _state;
    final status = (st['status'] ?? 'waiting').toString();

    return Scaffold(
      body: AuroraBackground(
        child: SafeArea(
          child: Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 6, 14, 6),
                child: Row(
                  children: [
                    IconButton(
                      icon: const Icon(Icons.arrow_back_rounded, color: kInk),
                      onPressed: () => Navigator.of(context).maybePop(),
                    ),
                    Text(
                      kind == 'xo' ? 'تيك تاك تو' : 'ستوب',
                      style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: kInk),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: g == null
                    ? const Center(child: CircularProgressIndicator())
                    : SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(14, 4, 14, 20),
                        child: kind == 'xo'
                            ? _xo(st, status)
                            : _categories(st, status),
                      ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _xo(Map<String, dynamic> st, String status) {
    final board = ((st['board'] as List?) ?? List.filled(9, null));
    final players = (st['players'] as List?) ?? const [];
    final mySymbol = players
        .whereType<Map>()
        .where((p) => (p['id'] as num?)?.toInt() == _me)
        .map((p) => (p['symbol'] ?? '').toString())
        .cast<String?>()
        .firstWhere((s) => true, orElse: () => null);
    final myTurn = (st['turn'] as num?)?.toInt() == _me && status == 'playing';

    return Column(
      children: [
        Text(
          status == 'waiting'
              ? 'مستنية حد ينضم'
              : (status == 'won'
                  ? 'الفايز: ${_winnerName(st)}'
                  : (status == 'draw' ? 'تعادل' : (myTurn ? 'دورك' : 'دور الخصم'))),
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: kInk),
        ),
        const SizedBox(height: 16),
        if (status == 'waiting')
          GradientButton(
            label: 'انضم للعبة',
            busy: _busy,
            onPressed: () => _run(() => context.read<AppState>().joinGame(widget.gameId)),
          )
        else
          AspectRatio(
            aspectRatio: 1,
            child: GridView.count(
              crossAxisCount: 3,
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              physics: const NeverScrollableScrollPhysics(),
              children: List.generate(9, (i) {
                final v = board.length > i ? board[i]?.toString() : null;
                return GestureDetector(
                  onTap: (myTurn && (v == null || v.isEmpty) && !_busy)
                      ? () => _run(() => context
                          .read<AppState>()
                          .gameMove(widget.gameId, {'action': 'move', 'index': i}))
                      : null,
                  child: Container(
                    decoration: glassDecoration(radius: 18),
                    alignment: Alignment.center,
                    child: v == null || v.isEmpty
                        ? const SizedBox()
                        : Text(
                            v,
                            style: TextStyle(
                              fontSize: 40,
                              fontWeight: FontWeight.w800,
                              color: v == mySymbol ? const Color(0xFF67E8F9) : const Color(0xFFF9A8D4),
                            ),
                          ),
                  ),
                );
              }),
            ),
          ),
        const SizedBox(height: 14),
        if (status == 'won' || status == 'draw')
          Text(
            'النتيجة النهائية: ${players.map((p) => p is Map ? '${p['name']} (${p['symbol']})' : '').join(' • ')}',
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 12.5, color: kMuted),
          ),
      ],
    );
  }

  String _winnerName(Map<String, dynamic> st) {
    final winner = st['winner'];
    final players = (st['players'] as List?) ?? const [];
    for (final p in players) {
      if (p is Map && p['symbol'] == winner) return (p['name'] ?? '').toString();
    }
    return '';
  }

  Widget _categories(Map<String, dynamic> st, String status) {
    final cats = ((st['categories'] as List?) ?? const []).map((e) => e.toString()).toList();
    final letter = (st['letter'] ?? '').toString();
    final players = (st['players'] as List?) ?? const [];
    final scores = (st['scores'] as Map?) ?? const {};

    if (status == 'waiting') {
      return Column(
        children: [
          Text('الحرف: $letter', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: kInk)),
          const SizedBox(height: 8),
          const Text('مستنية حد ينضم عشان نبدأ', style: TextStyle(color: kMuted)),
          const SizedBox(height: 16),
          GradientButton(
            label: 'انضم للعبة',
            busy: _busy,
            onPressed: () => _run(() => context.read<AppState>().joinGame(widget.gameId)),
          ),
        ],
      );
    }

    if (status == 'answering') {
      final answers = (st['answers'] as Map?) ?? const {};
      final submitted = answers.containsKey(_me);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Container(
                width: 56,
                height: 56,
                alignment: Alignment.center,
                decoration: glassDecoration(radius: 18),
                child: Text(letter,
                    style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800, color: kInk)),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('الجولة ${st['round']} من ${st['maxRounds']}',
                        style: const TextStyle(fontSize: 13.5, color: kMuted)),
                    Text('الوقت ${_clock((st['endsAt'] as num?)?.toInt() ?? 0)}',
                        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700, color: kInk)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          if (submitted)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 20),
              child: Text('استلمنا إجاباتك، مستنيين التاني',
                  textAlign: TextAlign.center, style: TextStyle(color: kMuted)),
            )
          else ...[
            for (final c in cats) ...[
              TextField(
                controller: _answers.putIfAbsent(c, () => TextEditingController()),
                style: const TextStyle(color: kInk),
                decoration: glassInput(hint: c),
              ),
              const SizedBox(height: 10),
            ],
            const SizedBox(height: 4),
            Row(
              children: [
                Expanded(
                  child: GradientButton(
                    label: 'ستوب',
                    busy: _busy,
                    height: 46,
                    onPressed: () => _submit(cats, stop: true),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(46),
                      side: BorderSide(color: Colors.white.withValues(alpha: 0.25)),
                      foregroundColor: kInk,
                    ),
                    onPressed: _busy ? null : () => _submit(cats, stop: false),
                    child: const Text('تسليم'),
                  ),
                ),
              ],
            ),
          ],
        ],
      );
    }

    if (status == 'review') {
      final answers = (st['answers'] as Map?) ?? const {};
      final other = players
          .whereType<Map>()
          .where((p) => (p['id'] as num?)?.toInt() != _me)
          .toList();
      final otherId = other.isEmpty ? null : (other.first['id'] as num?)?.toInt();
      final otherAnswers = otherId == null ? const {} : ((answers['$otherId'] as Map?) ?? const {});
      final reviews = (st['reviews'] as Map?) ?? const {};
      final already = reviews.containsKey(_me);
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('راجع إجابات ${other.isEmpty ? 'الخصم' : other.first['name']}',
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: kInk)),
          const SizedBox(height: 4),
          Text('الوقت ${_clock((st['reviewEndsAt'] as num?)?.toInt() ?? 0)}',
              style: const TextStyle(fontSize: 13, color: kMuted)),
          const SizedBox(height: 12),
          for (final c in cats)
            Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: glassDecoration(radius: 14),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(c, style: const TextStyle(fontSize: 11.5, color: kMuted)),
                        Text(
                          (otherAnswers[c] ?? '').toString().isEmpty
                              ? '—'
                              : (otherAnswers[c] ?? '').toString(),
                          style: const TextStyle(fontSize: 14.5, color: kInk),
                        ),
                      ],
                    ),
                  ),
                  Switch(
                    value: _marks[c] ?? false,
                    activeThumbColor: kBrand,
                    onChanged: already
                        ? null
                        : (v) => setState(() => _marks[c] = v),
                  ),
                ],
              ),
            ),
          if (!already)
            GradientButton(
              label: 'ابعت المراجعة',
              busy: _busy,
              height: 46,
              onPressed: () => _run(() => context
                  .read<AppState>()
                  .gameMove(widget.gameId, {'action': 'review', 'marks': _marks})),
            ),
        ],
      );
    }

    // scoring / done
    final last = (st['lastRound'] as Map?) ?? const {};
    final detail = (last['detail'] as Map?) ?? const {};
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(status == 'done' ? 'اللعبة خلصت' : 'نتيجة الجولة ${st['round']}',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: kInk)),
        const SizedBox(height: 10),
        for (final p in players.whereType<Map>())
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text('${p['name']}: ${scores['${p['id']}'] ?? 0} نقطة',
                style: const TextStyle(fontSize: 14, color: kInk)),
          ),
        const SizedBox(height: 12),
        for (final c in cats)
          if (detail[c] is Map)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(10),
              decoration: glassDecoration(radius: 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(c, style: const TextStyle(fontSize: 11.5, color: kMuted)),
                  for (final entry in (detail[c] as Map).entries)
                    Text(
                      '${entry.value['answer']} — ${entry.value['score']} نقطة',
                      style: const TextStyle(fontSize: 13.5, color: kInk),
                    ),
                ],
              ),
            ),
        if (status == 'scoring')
          GradientButton(
            label: 'الجولة اللي بعدها',
            busy: _busy,
            height: 46,
            onPressed: () => _run(() =>
                context.read<AppState>().gameMove(widget.gameId, {'action': 'next'})),
          ),
      ],
    );
  }

  Future<void> _submit(List<String> cats, {required bool stop}) async {
    final answers = <String, String>{};
    for (final c in cats) {
      answers[c] = _answers[c]?.text.trim() ?? '';
    }
    await _run(() => context.read<AppState>().gameMove(
          widget.gameId,
          {'action': 'submit', 'answers': answers, 'stop': stop},
        ));
  }
}
