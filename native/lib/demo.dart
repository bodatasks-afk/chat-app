import 'models.dart';

/// بيانات وهمية للعرض فقط: بتشتغل لما نبني بـ--dart-define=DEMO=1.
/// مش بتلمس السيرفر ومش بتستخدم أي حساب حقيقي.
const bool kDemo = bool.fromEnvironment('DEMO');

int demoInitialTab = 0;

final int _now = DateTime.now().millisecondsSinceEpoch;

AppUser demoMe() => AppUser(id: 1, username: 'boda', name: 'بودا');

List<Chat> demoChats() {
  final me = demoMe();
  final c1 = Chat(
    id: 10,
    type: 'direct',
    title: 'سارة',
    unread: 2,
    updatedAt: _now - 120000,
    other: AppUser(id: 2, username: 'sara', name: 'سارة'),
    lastMessage: Message(
      id: 101,
      chatId: 10,
      type: 'text',
      body: 'تمام، هبعتلك الملفات بعد شوية',
      sender: AppUser(id: 2, username: 'sara', name: 'سارة'),
      createdAt: _now - 120000,
    ),
  );
  final c2 = Chat(
    id: 11,
    type: 'group',
    title: 'فريق الشغل',
    unread: 0,
    updatedAt: _now - 900000,
    members: [me, AppUser(id: 3, username: 'omar', name: 'عمر')],
    lastMessage: Message(
      id: 102,
      chatId: 11,
      type: 'text',
      body: 'الاجتماع بكرة الساعة ١١',
      sender: AppUser(id: 3, username: 'omar', name: 'عمر'),
      createdAt: _now - 900000,
    ),
  );
  final c3 = Chat(
    id: 12,
    type: 'direct',
    title: 'محمد عبد الله',
    unread: 0,
    updatedAt: _now - 3600000,
    other: AppUser(id: 4, username: 'mohamed', name: 'محمد عبد الله'),
    lastMessage: Message(
      id: 103,
      chatId: 12,
      type: 'text',
      body: 'شكراً يا صاحبي 🙏',
      sender: me,
      createdAt: _now - 3600000,
    ),
  );
  final c4 = Chat(
    id: 13,
    type: 'group',
    title: 'العيلة',
    unread: 5,
    updatedAt: _now - 7200000,
    members: [me, AppUser(id: 5, username: 'mama', name: 'ماما')],
    lastMessage: Message(
      id: 104,
      chatId: 13,
      type: 'text',
      body: 'هتيجي امتى؟',
      sender: AppUser(id: 5, username: 'mama', name: 'ماما'),
      createdAt: _now - 7200000,
    ),
  );
  final c5 = Chat(
    id: 14,
    type: 'direct',
    title: 'نور',
    unread: 0,
    updatedAt: _now - 90000000,
    other: AppUser(id: 6, username: 'nour', name: 'نور'),
    lastMessage: Message(
      id: 105,
      chatId: 14,
      type: 'text',
      body: 'ماشي',
      sender: me,
      createdAt: _now - 90000000,
    ),
  );
  return [c1, c2, c3, c4, c5];
}

Chat demoChat() => demoChats().first;

List<Message> demoMessages() {
  final me = demoMe();
  final sara = AppUser(id: 2, username: 'sara', name: 'سارة');
  String body(String t) => t;
  return [
    Message(id: 201, chatId: 10, type: 'text', body: body('إزيك؟ عاملة إيه؟'), sender: sara, createdAt: _now - 5400000),
    Message(id: 202, chatId: 10, type: 'text', body: body('الحمد لله تمام، إنت أخبارك؟'), sender: me, createdAt: _now - 5300000, status: 'read'),
    Message(id: 203, chatId: 10, type: 'text', body: body('خلاصة المشروع خلصت؟'), sender: sara, createdAt: _now - 5200000),
    Message(id: 204, chatId: 10, type: 'text', body: body('لسه فاضل حاجات صغيرة، خلاص النهاردة'), sender: me, createdAt: _now - 5100000, status: 'delivered'),
    Message(id: 205, chatId: 10, type: 'text', body: body('جميل جدًا 👏'), sender: sara, createdAt: _now - 300000),
    Message(id: 206, chatId: 10, type: 'text', body: body('تمام، هبعتلك الملفات بعد شوية'), sender: sara, createdAt: _now - 120000),
  ];
}
