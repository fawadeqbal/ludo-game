// Urdu language option. The app is written in English; when Urdu is picked in Settings this file
// swaps the words on screen for their Urdu ones as pages draw, and puts the English back when
// English is picked again. Player names, room names and codes are left as they are.
// Add a line to UR to translate more of the app.
(() => {
  const UR = {
    // choosing teams (2026-12-22)
    'Your team': 'آپ کی ٹیم', 'Team 1': 'ٹیم 1', 'Team 2': 'ٹیم 2', 'Free place': 'خالی جگہ', 'Sit here': 'یہاں بیٹھیں', 'Move here': 'یہاں لائیں', 'Shuffle': 'ٹیمیں بدلیں', 'Shuffling…': 'ٹیمیں بدل رہی ہیں…',
    'Partners share the score. Tap a player to move them.': 'ساتھیوں کا اسکور ایک ہوتا ہے۔ کھلاڑی کو ہٹانے کے لیے اس پر دبائیں۔', 'Partners share the score. Tap a free place to change team.': 'ساتھیوں کا اسکور ایک ہوتا ہے۔ ٹیم بدلنے کے لیے خالی جگہ پر دبائیں۔', 'Now tap where they should sit.': 'اب وہ جگہ دبائیں جہاں انہیں بیٹھنا ہے۔',
    // winning a tournament (2026-12-22)
    'Champion!': 'چیمپئن!', 'Runner-up!': 'رنر اپ!', 'Share your win': 'اپنی جیت شیئر کریں', 'Collecting…': 'لیا جا رہا ہے…', 'title': 'خطاب', 'Top of the table': 'ٹیبل میں سب سے اوپر',
    // team results (2026-12-22)
    'Your team wins!': 'آپ کی ٹیم جیت گئی!', 'Your team won!': 'آپ کی ٹیم جیت گئی!', 'Your team lost': 'آپ کی ٹیم ہار گئی',
    // the table page: big tables to swipe through (2026-12-21)
    'Just for fun': 'صرف تفریح کے لیے', 'Free · Lose −15': 'مفت · ہار پر −15', 'A win pays 25 coins': 'جیت پر 25 سکے', 'Choose this table': 'یہ ٹیبل چنیں',
    'Change the table': 'ٹیبل بدلیں', 'Use this table': 'یہ ٹیبل لیں', 'Use the free table': 'مفت ٹیبل لیں', 'Entry fee': 'داخلہ فیس', 'Use this entry fee': 'یہ داخلہ فیس لیں',
    'Make it free': 'مفت کر دیں', 'Locked': 'بند', 'Free to enter': 'داخلہ مفت', 'Pot grows with every player': 'ہر کھلاڑی کے ساتھ انعام بڑھتا ہے', 'No entry fee': 'کوئی داخلہ فیس نہیں',
    'Free tournament': 'مفت ٹورنامنٹ', 'No tables open': 'کوئی ٹیبل کھلی نہیں', 'Previous table': 'پچھلی ٹیبل', 'Next table': 'اگلی ٹیبل',
    'You only meet players at the same table.': 'آپ صرف اسی ٹیبل کے کھلاڑیوں سے ملتے ہیں۔', 'You only meet players at the same table and board.': 'آپ صرف اسی ٹیبل اور بورڈ کے کھلاڑیوں سے ملتے ہیں۔',
    'Everyone pays this to join. The pot grows with every player.': 'شامل ہونے کے لیے سب یہ دیتے ہیں۔ ہر کھلاڑی کے ساتھ انعام بڑھتا ہے۔',
    // named tables and finding a player (2026-12-20)
    'Opponent found!': 'مخالف مل گیا!', 'Prize': 'انعام', 'points': 'پوائنٹس', 'Free table': 'مفت ٹیبل', 'Win +25 points': 'جیت پر +25 پوائنٹس',
    'Nobody\'s free right now. You can keep looking or play the computer.': 'ابھی کوئی فارغ نہیں۔ آپ ڈھونڈتے رہیں یا کمپیوٹر سے کھیلیں۔',
    // quick match tables (2026-12-20)
    'Choose a table': 'ٹیبل چنیں', 'Play ranked': 'رینکڈ کھیلیں', 'Tap to choose': 'چننے کے لیے دبائیں',
    'No entry · A win pays 25 coins': 'کوئی داخلہ نہیں · جیت پر 25 سکے', 'Free · Win +25 points': 'مفت · جیت پر +25 پوائنٹس',
    'Free · Win +25 points, lose −15': 'مفت · جیت پر +25، ہار پر −15', 'Free table · No entry': 'مفت ٹیبل · کوئی داخلہ نہیں',
    'Save your progress first': 'پہلے اپنی پیش رفت محفوظ کریں', 'Save your progress': 'پیش رفت محفوظ کریں',
    'Save your progress to play for coins.': 'سکوں کے لیے کھیلنے کو اپنی پیش رفت محفوظ کریں۔',
    'If nobody is free in 30 seconds, you can play the computer instead.': 'اگر 30 سیکنڈ میں کوئی نہ ملے تو آپ کمپیوٹر سے کھیل سکتے ہیں۔',
    'No tables are open for this game right now. Check back soon.': 'اس گیم کی ابھی کوئی ٹیبل کھلی نہیں۔ کچھ دیر بعد دیکھیں۔',
    'Starter table': 'اسٹارٹر ٹیبل', 'Rookie table': 'روکی ٹیبل', 'Copper table': 'کاپر ٹیبل', 'Champion table': 'چیمپئن ٹیبل', 'Pot': 'کل رقم', 'No coins': 'کوئی سکے نہیں', 'No entry': 'کوئی داخلہ نہیں', 'Table': 'ٹیبل', 'Bronze table': 'برانز ٹیبل', 'Silver table': 'سلور ٹیبل', 'Gold table': 'گولڈ ٹیبل', 'Platinum table': 'پلاٹینم ٹیبل',
    'Diamond table': 'ڈائمنڈ ٹیبل', 'Master table': 'ماسٹر ٹیبل', 'Legend table': 'لیجنڈ ٹیبل', 'Royal table': 'رائل ٹیبل', 'Emperor table': 'ایمپرر ٹیبل',
    // coin tables: the pot on the board and the payout (2026-12-20)
    'in the pot': 'انعام میں', 'Winner takes': 'جیتنے والے کو ملیں گے', 'You won the pot!': 'آپ نے انعام جیت لیا!',
    'Pot split!': 'انعام بٹ گیا!', 'Collect': 'لے لیں', 'You won the pot': 'آپ نے انعام جیتا', 'Your share of the pot': 'انعام میں آپ کا حصہ',
    'A tie splits the pot. If you leave during the game, your entry stays in the pot.': 'برابری پر انعام بٹ جاتا ہے۔ گیم کے دوران چھوڑنے پر آپ کا داخلہ انعام میں رہتا ہے۔',
    // replays on the game board (2026-12-20)
    'Clip not available': 'کلپ دستیاب نہیں', 'The game plays again on its own board, full screen. Your phone\'s screen recorder makes the video.': 'گیم اپنے بورڈ پر پوری اسکرین پر دوبارہ چلتی ہے۔ ویڈیو آپ کے فون کا اسکرین ریکارڈر بناتا ہے۔',
    'Speed': 'رفتار', 'Start your screen recording.': 'اسکرین ریکارڈنگ شروع کریں۔', 'Tap Start below.': 'نیچے اسٹارٹ دبائیں۔', 'Stop the recording at the end.': 'آخر میں ریکارڈنگ بند کریں۔',
    'Record again': 'دوبارہ ریکارڈ کریں', 'Stop the screen recording now': 'اب اسکرین ریکارڈنگ بند کریں',
    'Slow': 'آہستہ', 'Fast': 'تیز', 'Watch again': 'دوبارہ دیکھیں', 'Replay over': 'ری پلے ختم',
    'Carrom games can be played back from the games played after replays came in.': 'کیرم کی وہ گیمیں دوبارہ دیکھی جا سکتی ہیں جو ری پلے آنے کے بعد کھیلی گئیں۔',
    // new room flow (2026-12-19)
    'Pick a game to start': 'شروع کرنے کے لیے گیم چنیں',
    'Selected game': 'چنی ہوئی گیم',
    'Fast play settings': 'جلدی کھیلنے کی سیٹنگز',
    'Who can join?': 'کون شامل ہو سکتا ہے؟',
    'Public': 'سب کے لیے',
    'Invite only': 'صرف دعوت سے',
    'Customize': 'بدلیں',
    'Customize rules': 'قواعد بدلیں',
    'Save rules': 'قواعد محفوظ کریں',
    'Rules saved': 'قواعد محفوظ ہو گئے',
    'Change': 'بدلیں',
    'No coins at stake': 'کوئی سکے داؤ پر نہیں',
    'Winner takes the pot': 'جیتنے والا سب لے جائے',
    'Friendly · Play now': 'دوستانہ · ابھی کھیلیں',
    'Popular': 'مقبول',
    'You can change the rules in the lobby later.': 'قواعد بعد میں لابی میں بھی بدل سکتے ہیں۔',
    'Pick a game, then a table': 'گیم چنیں، پھر ٹیبل',
    'Pick a game to practise': 'پریکٹس کے لیے گیم چنیں',
    'Free table': 'مفت ٹیبل',
    'Coin tables': 'سکوں کی ٹیبلیں',
    'No coins · just for fun': 'کوئی سکے نہیں · صرف مزے کے لیے',
    'Play against': 'کس کے خلاف کھیلیں',
    'No games are open for this right now. Check back soon.': 'ابھی اس کے لیے کوئی گیم کھلی نہیں۔ کچھ دیر بعد دیکھیں۔',
    'Play on one phone': 'ایک فون پر کھیلیں',
    'Pass one phone around. No internet needed once a game starts.': 'ایک ہی فون باری باری دیں۔ گیم شروع ہونے کے بعد انٹرنیٹ کی ضرورت نہیں۔',
    'Pick the game for your tournament': 'اپنے ٹورنامنٹ کی گیم چنیں',
    'How many players?': 'کتنے کھلاڑی؟',
    'Names': 'نام',
    'Pass the phone on each turn': 'ہر باری پر فون آگے دیں',
    'Tournament settings': 'ٹورنامنٹ کی سیٹنگز',
    'Invite players next': 'اس کے بعد کھلاڑیوں کو بلائیں',
    'Active': 'جاری',
    'Mine': 'میرے',
    'Open for sign-up': 'شامل ہونے کے لیے کھلے',
    'Won by you': 'آپ نے جیتے',
    'You won it!': 'آپ جیت گئے!',
    'Running': 'جاری',
    'Sign-up open': 'شمولیت کھلی',
    'No tournaments are running right now.': 'ابھی کوئی ٹورنامنٹ نہیں چل رہا۔',
    'Finished tournaments show here.': 'ختم ہونے والے ٹورنامنٹ یہاں دکھیں گے۔',
    'Start one': 'ایک شروع کریں',
    'Anyone can find it under Open tournaments and join until the draw.': 'کوئی بھی اسے کھلے ٹورنامنٹس میں ڈھونڈ کر قرعہ اندازی تک شامل ہو سکتا ہے۔',
    'Public tournament': 'عوامی ٹورنامنٹ',
    'Joining…': 'شامل ہو رہے ہیں…',
    'Free': 'مفت',
    'No public tournaments are open right now. Make one and set it to Public.': 'ابھی کوئی عوامی ٹورنامنٹ کھلا نہیں۔ ایک بنائیں اور اسے عوامی رکھیں۔',
    'Your tournament is public. Anyone can find it under Open.': 'آپ کا ٹورنامنٹ عوامی ہے۔ کوئی بھی اسے کھلے میں ڈھونڈ سکتا ہے۔',
    'Only people with the code or link can join now.': 'اب صرف کوڈ یا لنک والے لوگ شامل ہو سکتے ہیں۔',
    'Save your progress to play tournaments.': 'ٹورنامنٹ کھیلنے کے لیے اپنی پیش رفت محفوظ کریں۔',
    // home menu (2026-12-17)
    'Lucky dice': 'لکی ڈائس',
    'Calendar': 'کیلنڈر',
    'Open rooms': 'کھلے کمرے',
    'Inbox': 'ان باکس',
    'Install app': 'ایپ انسٹال کریں',
    'Dark mode': 'ڈارک موڈ',
    'Light mode': 'لائٹ موڈ',
    'Sound on': 'آواز آن',
    'Sound off': 'آواز بند',
    'Invite friends, you both win': 'دوستوں کو بلائیں، دونوں جیتیں',
    // notification center (0052)
    'Notifications': 'اطلاعات',
    'Mark all read': 'سب پڑھا ہوا کریں',
    'Clear read': 'پڑھی ہوئی ہٹائیں',
    'Games': 'گیمز',
    'Rewards': 'انعامات',
    'News': 'خبریں',
    'Today': 'آج',
    'Yesterday': 'کل',
    'Earlier': 'پہلے',
    'Just now': 'ابھی',
    'Read': 'پڑھا ہوا',
    'Unread': 'نہیں پڑھا',
    'Delete': 'حذف کریں',
    'Undo': 'واپس',
    'Load more': 'مزید دیکھیں',
    'Notification deleted': 'اطلاع حذف ہو گئی',
    'All marked as read': 'سب پڑھا ہوا ہو گیا',
    'Cleared': 'صاف ہو گیا',
    'Nothing read to clear': 'ہٹانے کو کچھ پڑھا ہوا نہیں',
    'Clear read notifications?': 'پڑھی ہوئی اطلاعات ہٹائیں؟',
    "Everything you've read goes from this list on all your devices.": 'آپ کی پڑھی ہوئی ہر اطلاع آپ کے تمام آلات پر اس فہرست سے ہٹ جائے گی۔',
    "You're all caught up": 'آپ سب دیکھ چکے ہیں',
    'Friend requests, invites, rewards and news show up here.': 'دوستی کی درخواستیں، دعوتیں، انعامات اور خبریں یہاں نظر آئیں گی۔',
    'Swipe a notification left or right for more': 'مزید کے لیے اطلاع کو بائیں یا دائیں سوائپ کریں',
    'Tap to accept or decline.': 'قبول یا رد کرنے کے لیے دبائیں۔',
    "You're friends now. Invite them to a game.": 'اب آپ دوست ہیں۔ انہیں گیم میں بلائیں۔',
    'Your match is ready': 'آپ کا میچ تیار ہے',
    'Get ready. The organiser makes the draw soon.': 'تیار ہو جائیں۔ منتظم جلد قرعہ اندازی کرے گا۔',
    'See the final table.': 'آخری ٹیبل دیکھیں۔',
    'See how it ended.': 'دیکھیں کیسے ختم ہوا۔',
    'Your season reward is waiting': 'آپ کا سیزن انعام منتظر ہے',
    'Your tournament prize is waiting': 'آپ کا ٹورنامنٹ انعام منتظر ہے',
    "Your champion's reward is waiting": 'آپ کا چیمپئن انعام منتظر ہے',
    'Challenge rewards are waiting': 'چیلنج کے انعامات منتظر ہیں',
    'Bonus for all challenges is waiting': 'تمام چیلنجز کا بونس منتظر ہے',
    'A gift is waiting': 'ایک تحفہ منتظر ہے',
    'A reward is waiting': 'ایک انعام منتظر ہے',
    'Claim it in your stash.': 'اسے اپنے خزانے سے وصول کریں۔',
    'Claim them in your stash.': 'انہیں اپنے خزانے سے وصول کریں۔',
    'Your daily reward is ready': 'آپ کا روزانہ انعام تیار ہے',
    'Claim it before midnight to keep your streak.': 'اپنا سلسلہ جاری رکھنے کے لیے آدھی رات سے پہلے وصول کریں۔',
    'Your club was closed': 'آپ کا کلب بند کر دیا گیا',
    'You can join or start another club.': 'آپ کوئی اور کلب شامل ہو سکتے ہیں یا بنا سکتے ہیں۔',
    'You can invite players and run club games.': 'آپ کھلاڑیوں کو بلا سکتے ہیں اور کلب گیمز چلا سکتے ہیں۔',
    'Thanks for your report': 'رپورٹ کا شکریہ',
    'Our team looked into it. Reports help keep Game Night friendly.': 'ہماری ٹیم نے اسے دیکھ لیا۔ رپورٹس گیم نائٹ کو دوستانہ رکھنے میں مدد دیتی ہیں۔',
    'Chat is off for you for now': 'فی الحال آپ کے لیے چیٹ بند ہے',
    // invite friends and lucky boxes (0030)
    'Invite friends. You both win.': 'دوستوں کو بلائیں۔ دونوں جیتیں۔',
    'Your invite code': 'آپ کا دعوتی کوڈ',
    'Copy code': 'کوڈ کاپی کریں',
    'How it works': 'یہ کیسے کام کرتا ہے',
    'Rewards go to your stash': 'انعامات آپ کے خزانے میں جاتے ہیں',
    'You get': 'آپ کو ملے گا',
    'They get': 'انہیں ملے گا',
    'Invite milestones': 'دعوت کے سنگ میل',
    'Got an invite code?': 'دعوتی کوڈ ہے؟',
    'Use code': 'کوڈ استعمال کریں',
    'You were invited by': 'آپ کو دعوت دی',
    'Invite friends, get rewards': 'دوستوں کو بلائیں، انعام پائیں',
    'A friend invited you': 'ایک دوست نے آپ کو بلایا ہے',
    'Welcome gift': 'خوش آمدید تحفہ',
    'Lucky boxes': 'لکی باکس',
    'Lucky box': 'لکی باکس',
    'Golden box': 'سنہری باکس',
    'Diamond box': 'ہیرے کا باکس',
    '5 Lucky boxes': '5 لکی باکس',
    'Open': 'کھولیں',
    "What's inside": 'اندر کیا ہے',
    'No boxes yet': 'ابھی کوئی باکس نہیں',
    'Use it now': 'ابھی استعمال کریں',
    'Open yours ›': 'اپنے کھولیں ›',
    'Boxes': 'باکس',
    // start screen, activities, stash, shop and re-rolls (0029)
    'New room': 'نیا روم',
    'Game': 'گیم',
    'Rules': 'قواعد',
    'Play for': 'کس لیے کھیلیں',
    'Who you play': 'کس سے کھیلیں',
    'Friendly': 'دوستانہ',
    'Coin table': 'سکوں کی میز',
    'Ranked': 'رینکڈ',
    'Practice': 'پریکٹس',
    'Entry': 'داخلہ',
    'Room name': 'روم کا نام',
    'Start practice': 'پریکٹس شروع کریں',
    'Find a ranked match': 'رینکڈ میچ تلاش کریں',
    'Gem re-rolls': 'جواہر سے دوبارہ رول',
    'Re-roll': 'دوبارہ رول',
    'Tap again': 'دوبارہ دبائیں',
    'Every roll stands.': 'ہر رول برقرار رہتا ہے۔',
    'Activities': 'سرگرمیاں',
    'Daily': 'روزانہ',
    'Weekly': 'ہفتہ وار',
    'Milestones': 'سنگ میل',
    'Daily missions': 'روزانہ مشنز',
    'This week': 'یہ ہفتہ',
    'Claim': 'وصول کریں',
    'Claimed!': 'وصول ہو گیا!',
    '✓ Claimed': '✓ وصول شدہ',
    'For good': 'ہمیشہ کے لیے',
    'Each milestone has tiers. Claim one to unlock the next.': 'ہر سنگ میل کے درجے ہیں۔ ایک وصول کریں تو اگلا کھلتا ہے۔',
    'Stash': 'خزانہ',
    'Claim all': 'سب وصول کریں',
    'Nothing waiting': 'کچھ انتظار میں نہیں',
    'Claim them into your wallet and inventory.': 'انہیں اپنے والٹ اور انوینٹری میں لیں۔',
    'Rewards from seasons, tournaments, levels, challenges and activities land here.': 'سیزن، ٹورنامنٹ، لیول، چیلنج اور سرگرمیوں کے انعامات یہاں آتے ہیں۔',
    'Claimed lately': 'حال ہی میں وصول کیے',
    'See activities': 'سرگرمیاں دیکھیں',
    'Open the shop': 'دکان کھولیں',
    'Shop': 'دکان',
    'Deals': 'ڈیلز',
    'Coins': 'سکے',
    'Gems': 'جواہر',
    'Bundles': 'بنڈل',
    'Items': 'اشیاء',
    'Looks': 'انداز',
    'Free gift': 'مفت تحفہ',
    'Daily deals': 'آج کی ڈیلز',
    'Paid with gems': 'جواہر سے',
    'Paid with coins': 'سکوں سے',
    'Starter pack': 'اسٹارٹر پیک',
    'Pro pack': 'پرو پیک',
    'Dice re-roll': 'ڈائس دوبارہ رول',
    'Tap to buy': 'خریدنے کے لیے دبائیں',
    'Bought': 'خرید لیا',
    'Tomorrow': 'کل',
    'Coins and gems are play money. Nothing in the shop costs real money, and nothing can be cashed out.': 'سکے اور جواہر کھیل کے پیسے ہیں۔ دکان میں کچھ بھی اصلی پیسوں سے نہیں، اور کچھ بھی کیش نہیں ہوتا۔',
    // home, menus and pages
    // fair dice and crash reports (2026-12-15)
    'Carrom': 'کیرم', 'Beta': 'بیٹا', 'Pull back': 'پیچھے کھینچیں', 'and let go to shoot': 'اور چھوڑ کر شاٹ ماریں', 'Slide to place the striker': 'اسٹرائیکر رکھنے کے لیے سلائیڈ کریں',
    'Points': 'پوائنٹس', 'Shoot again!': 'دوبارہ شاٹ ماریں!', 'Board cleared!': 'بورڈ صاف!', 'Turns for each player': 'ہر کھلاڑی کی باریاں', 'Time for each shot': 'ہر شاٹ کا وقت',
    'When time runs out, that turn is over.': 'وقت ختم ہونے پر وہ باری ختم ہو جاتی ہے۔', 'Every shot': 'ہر شاٹ', 'Move the striker off the disc first': 'پہلے اسٹرائیکر کو گوٹی سے ہٹائیں',
    'Flick the striker and pocket the discs. White 20, black 10, the red queen 50.': 'اسٹرائیکر چلائیں اور گوٹیاں پاکٹ کریں۔ سفید 20، کالی 10، لال رانی 50۔',
    'Standings': 'اسٹینڈنگز', 'Past seasons': 'پچھلے سیزن', 'Season rewards': 'سیزن کے انعامات',
    'A win is +25 points, a loss −15, a tie +5. Silver at 300, Gold at 700 and Diamond at 1200.': 'جیت پر +25 پوائنٹس، ہار پر −15، برابری پر +5۔ 300 پر سلور، 700 پر گولڈ اور 1200 پر ڈائمنڈ۔',
    'Everyone starts here': 'سب یہاں سے شروع کرتے ہیں', 'Added to your wallet.': 'آپ کے والٹ میں شامل کر دیا گیا۔', 'See final standings': 'آخری اسٹینڈنگز دیکھیں',
    'None of your friends played ranked then.': 'اس وقت آپ کے کسی دوست نے رینکڈ نہیں کھیلا۔', "You didn't play ranked that season.": 'آپ نے اس سیزن میں رینکڈ نہیں کھیلا۔',
    'No finished seasons yet. Final results show here after the season ends.': 'ابھی کوئی سیزن ختم نہیں ہوا۔ سیزن ختم ہونے کے بعد آخری نتائج یہاں دکھیں گے۔',
    "Your friends' games": 'آپ کے دوستوں کی گیمز', 'Watch live': 'لائیو دیکھیں', 'Playing now': 'ابھی کھیل رہے ہیں',
    'Friends can watch my games': 'دوست میری گیمز دیکھ سکتے ہیں', 'Friends can watch your games': 'دوست آپ کی گیمز دیکھ سکتے ہیں', "Friends can't watch your games now": 'اب دوست آپ کی گیمز نہیں دیکھ سکتے',
    "Your friends can follow your friendly and quick games live. They can't see the room chat or hear voice. Ranked games are never shown.": 'آپ کے دوست آپ کی دوستانہ اور کوئیک گیمز لائیو دیکھ سکتے ہیں۔ وہ روم چیٹ نہیں دیکھ سکتے اور آواز نہیں سن سکتے۔ رینکڈ گیمز کبھی نہیں دکھائی جاتیں۔',
    'Back to friends': 'دوستوں پر واپس', 'Game over': 'گیم ختم', "This game has ended, so it can't be watched any more.": 'یہ گیم ختم ہو گئی، اس لیے اب اسے دیکھا نہیں جا سکتا۔',
    'Add a bot': 'بوٹ شامل کریں', 'Bot': 'بوٹ', 'Remove the bots to play for coins': 'سکوں پر کھیلنے کے لیے بوٹس ہٹائیں',
    "Games with a bot are just for fun: they don't count for history, the leaderboard, ranked or coins. If someone leaves, a bot plays their seat.": 'بوٹ والی گیمز صرف تفریح کے لیے ہیں: یہ ہسٹری، لیڈر بورڈ، رینکڈ یا سکوں میں نہیں گنی جاتیں۔ اگر کوئی چلا جائے تو بوٹ اس کی جگہ کھیلتا ہے۔',
    "Bots can only join friendly rooms": 'بوٹس صرف دوستانہ رومز میں آ سکتے ہیں', "Bots can't be added as friends": 'بوٹس کو دوست نہیں بنایا جا سکتا',
    'Quick emotes': 'فوری ایموٹس', 'Emotes': 'ایموٹس', 'Send an emote': 'ایموٹ بھیجیں', 'Nice roll!': 'زبردست رول!', 'Good game': 'اچھی گیم', 'So close!': 'بس تھوڑا سا!',
    'One emote every 2 seconds': 'ہر 2 سیکنڈ میں ایک ایموٹ', 'Everyone in the room sees it. Turn emotes off in the game menu.': 'روم میں سب اسے دیکھتے ہیں۔ گیم مینو میں ایموٹس بند کر سکتے ہیں۔',
    'Your game is still on': 'آپ کی گیم ابھی جاری ہے', 'Go back': 'واپس جائیں', 'Back to your game': 'اپنی گیم پر واپس', 'Game Night by Fawad Iqbal': 'گیم نائٹ، از فواد اقبال',
    'Fair dice': 'منصفانہ ڈائس', 'Fair play': 'منصفانہ کھیل', '🎲 Fair dice check': '🎲 ڈائس کی جانچ', 'How online rolls are made': 'آن لائن رول کیسے ہوتے ہیں',
    '1 year': '1 سال', 'Your rolls, all time': 'آپ کے رول، شروع سے', 'Counting the dice…': 'ڈائس گنے جا رہے ہیں…',
    'No online rolls here yet.': 'یہاں ابھی کوئی آن لائن رول نہیں۔',
    'Every online roll is made on the server. See how often each face has come up.': 'ہر آن لائن رول سرور پر ہوتا ہے۔ دیکھیں ہر نمبر کتنی بار آیا۔',
    "The dice counts aren't ready yet. They'll show here soon.": 'ڈائس کی گنتی ابھی تیار نہیں۔ جلد یہاں نظر آئے گی۔',
    'Not enough rolls yet to tell. Check again after a few more games.': 'ابھی اتنے رول نہیں کہ کچھ کہا جا سکے۔ چند اور گیمز کے بعد دیکھیں۔',
    'These rolls look fair. Each face comes up about 1 time in 6, as it should.': 'یہ رول منصفانہ لگتے ہیں۔ ہر نمبر تقریباً 6 میں سے 1 بار آتا ہے، جیسا ہونا چاہیے۔',
    'These counts are a little further from even than usual. Chance alone does this about 1 time in 100.': 'یہ گنتی معمول سے کچھ زیادہ غیر برابر ہے۔ صرف اتفاق سے ایسا تقریباً 100 میں سے 1 بار ہوتا ہے۔',
    "Games against the computer are played on your phone and aren't counted here.": 'کمپیوٹر کے خلاف گیمز آپ کے فون پر کھیلی جاتی ہیں اور یہاں نہیں گنی جاتیں۔',
    'The dashed line is 1 in 6 (16.7%). Short runs are never perfectly even, just like real dice.': 'ڈیش والی لکیر 6 میں سے 1 (16.7%) ہے۔ کم رولز میں گنتی کبھی بالکل برابر نہیں ہوتی، بالکل اصلی ڈائس کی طرح۔',
    // screens, game menu, profile and settings (2026-12)
    'Filter and sort': 'فلٹر اور ترتیب', 'Show results': 'نتائج دکھائیں', 'Reset filters': 'فلٹر ختم کریں', 'Ranked by': 'درجہ بندی:', 'No one here yet': 'ابھی یہاں کوئی نہیں', 'Play a game': 'گیم کھیلیں', 'Shop ›': 'دکان ›', 'No items yet': 'ابھی کوئی آئٹم نہیں', 'Coin boosts, challenge swaps and streak freezes are in the shop.': 'کوائن بوسٹ، چیلنج سواپ اور اسٹریک فریز دکان میں ہیں۔', 'Challenge swaps and streak freezes are used for you when you need them.': 'چیلنج سواپ اور اسٹریک فریز ضرورت پر خود استعمال ہو جاتے ہیں۔', 'Free coins daily': 'روزانہ مفت سکے', 'Rolls for each player': 'ہر کھلاڑی کے رولز', 'Everyone': 'سب', 'Played with me': 'میرے ساتھ کھیلے', 'With you': 'آپ کے ساتھ', 'All time': 'ہمیشہ', '30 days': '30 دن', '7 days': '7 دن', 'Show more': 'مزید دکھائیں',
    'Menu': 'مینو', 'Sound': 'آواز', 'Keep playing': 'کھیلتے رہیں', 'Keep watching': 'دیکھتے رہیں', 'Leave game': 'گیم چھوڑیں', 'Quit practice': 'پریکٹس ختم کریں', 'Stop watching': 'دیکھنا بند کریں', 'Leave': 'چھوڑیں', 'Tap again to quit': 'ختم کرنے کے لیے دوبارہ دبائیں', 'Stadium': 'اسٹیڈیم', 'Your inventory': 'آپ کا سامان', 'Wallet': 'بٹوہ', 'Daily': 'روزانہ', 'Inventory': 'سامان', 'Get more items': 'مزید آئٹم لیں', 'Get more': 'مزید لیں', 'History': 'تاریخ', 'Profile': 'پروفائل', 'Room': 'کمرہ', 'Scorecard': 'اسکور کارڈ', 'Replay': 'ری پلے', 'Your account': 'آپ کا اکاؤنٹ', 'Club': 'کلب', 'Watching': 'دیکھ رہے ہیں', 'Settings': 'ترتیبات', 'Account': 'اکاؤنٹ', 'Change your name': 'اپنا نام بدلیں', 'Your photo': 'آپ کی تصویر', 'Change photo': 'تصویر بدلیں', 'Tap again to remove': 'ہٹانے کے لیے دوبارہ دبائیں', 'Win rate': 'جیت کی شرح', 'Best streak': 'بہترین سلسلہ', 'Titles': 'ٹائٹل', 'Best game': 'بہترین گیم', 'Looks to try': 'آزمانے کے لیے', 'What you own': 'جو آپ کا ہے', 'Rewards': 'انعامات', 'Guest account': 'مہمان اکاؤنٹ', 'Save': 'محفوظ کریں', 'No games together yet': 'ابھی تک ساتھ کوئی گیم نہیں', 'Level': 'لیول', 'Friends see it in rooms, on the leaderboard and on your profile.': 'دوست اسے کمروں، لیڈر بورڈ اور آپ کی پروفائل پر دیکھتے ہیں۔', 'Your progress is only on this phone. Save it to keep it.': 'آپ کی پیش رفت صرف اس فون پر ہے۔ اسے رکھنے کے لیے محفوظ کریں۔', 'Back': 'واپس', 'Home': 'ہوم', 'Change your photo': 'اپنی تصویر بدلیں', 'Your things': 'آپ کی چیزیں',
    'Game Night': 'گیم نائٹ', 'Night': 'نائٹ', 'Play': 'کھیلیں', 'Ranked': 'رینکڈ', 'Join': 'شامل ہوں', 'Leaderboard': 'لیڈر بورڈ',
    'Friends': 'دوست', 'Clubs': 'کلب', 'Rooms': 'کمرے', 'Locker': 'لاکر', 'Tournaments': 'ٹورنامنٹ', 'Tournament': 'ٹورنامنٹ',
    'How to play': 'کیسے کھیلیں', 'My games': 'میری گیمز', 'Your games': 'آپ کی گیمز', 'Back home': 'واپس ہوم', 'Continue': 'جاری رکھیں',
    'Join a game': 'گیم میں شامل ہوں', 'Join with code': 'کوڈ سے شامل ہوں', 'Code or link': 'کوڈ یا لنک', 'Create room': 'کمرہ بنائیں',
    'New room': 'نیا کمرہ', 'Create a new room': 'نیا کمرہ بنائیں', 'Create a room and invite friends': 'کمرہ بنائیں اور دوستوں کو بلائیں',
    'Quick match': 'فوری میچ', 'Play someone now': 'ابھی کسی سے کھیلیں', 'Climb the tiers': 'درجے چڑھیں', 'Vs computer': 'کمپیوٹر کے خلاف',
    'Play vs computer': 'کمپیوٹر سے کھیلیں', 'Practise any time': 'جب چاہیں مشق کریں', 'Offline': 'آف لائن', 'Play offline': 'آف لائن کھیلیں',
    'Play offline on one device': 'ایک فون پر آف لائن کھیلیں', 'One phone around the table': 'ایک فون، سب کے ہاتھ میں',
    'Choose a game': 'گیم چنیں', 'More games coming soon': 'مزید گیمز جلد آ رہی ہیں', 'Double six dice': 'ڈبل سکس ڈائس', 'Snakes and ladders': 'سانپ سیڑھی',
    'Board': 'بورڈ', 'Easy': 'آسان', 'Medium': 'درمیانہ', 'Hard': 'مشکل', 'Same ladders, only 3 short snakes': 'وہی سیڑھیاں، صرف 3 چھوٹے سانپ',
    'Same ladders, 5 snakes': 'وہی سیڑھیاں، 5 سانپ', 'Same ladders, 8 snakes': 'وہی سیڑھیاں، 8 سانپ',
    'You only meet players who picked the same board, so the match is fair.': 'آپ صرف انہی کھلاڑیوں سے ملیں گے جنہوں نے یہی بورڈ چنا، تاکہ مقابلہ برابر ہو۔',
    'Fixtures and stages': 'میچ اور مرحلے', 'Run a cup or a league': 'کپ یا لیگ کروائیں', 'Dice games with friends, live on every phone.': 'دوستوں کے ساتھ ڈائس گیمز، ہر فون پر لائیو۔',
    // sign in
    'Sign in': 'سائن ان', 'Sign out': 'سائن آؤٹ', 'Create account': 'اکاؤنٹ بنائیں', 'Email': 'ای میل', 'Password': 'پاس ورڈ', 'New password': 'نیا پاس ورڈ',
    'Your name': 'آپ کا نام', 'Forgot password?': 'پاس ورڈ بھول گئے؟', 'Back to sign in': 'واپس سائن ان',
    'Password saved': 'پاس ورڈ محفوظ ہو گیا', 'Email confirmed. Welcome!': 'ای میل کی تصدیق ہو گئی۔ خوش آمدید!',
    // general
    'Season': 'سیزن', 'Season standings': 'سیزن کی درجہ بندی', 'See who leads this month': 'دیکھیں اس مہینے کون آگے ہے', 'Not ranked yet this season': 'اس سیزن میں ابھی رینک نہیں',
    'Only ranked games count. Win for +25 points, lose for −15, tie for +5.': 'صرف رینکڈ گیمز گنی جاتی ہیں۔ جیت پر +25، ہار پر −15، برابری پر +5۔',
    'Double six': 'ڈبل سکس', 'Snakes': 'سانپ سیڑھی', 'Sort': 'ترتیب', 'Season page': 'سیزن کا صفحہ', 'Only you so far': 'ابھی صرف آپ',
    'No friends on the board yet': 'بورڈ پر ابھی کوئی دوست نہیں', "Add friends, then finish a game with them, and you'll see how you compare.": 'دوست شامل کریں اور ان کے ساتھ گیم مکمل کریں، پھر دیکھیں آپ کہاں ہیں۔',
    'None of your friends play ranked yet': 'آپ کا کوئی دوست ابھی رینکڈ نہیں کھیلتا', 'No ranked games yet this season': 'اس سیزن میں ابھی کوئی رینکڈ گیم نہیں',
    "Ranked games earn points for this month's standings. Win for +25.": 'رینکڈ گیمز سے اس مہینے کی درجہ بندی کے پوائنٹس ملتے ہیں۔ جیت پر +25۔',
    "You haven't played ranked this season. Play a ranked game to get on the board.": 'آپ نے اس سیزن میں رینکڈ نہیں کھیلا۔ بورڈ پر آنے کے لیے ایک رینکڈ گیم کھیلیں۔',
    "You're offline. Reconnecting…": 'آپ آف لائن ہیں۔ دوبارہ جڑ رہے ہیں…', '✓ Back online': '✓ دوبارہ آن لائن', 'Trying again…': 'دوبارہ کوشش ہو رہی ہے…',
    "You're offline. This needs the internet.": 'آپ آف لائن ہیں۔ اس کے لیے انٹرنیٹ چاہیے۔', "You're offline. Connect and try again.": 'آپ آف لائن ہیں۔ انٹرنیٹ سے جڑ کر دوبارہ کوشش کریں۔',
    'Tap sound': 'ٹیپ کی آواز', 'This is taking longer than usual.': 'اس میں معمول سے زیادہ وقت لگ رہا ہے۔', 'by Fawad Iqbal': 'از فواد اقبال',
    'Loading…': 'لوڈ ہو رہا ہے…', 'Try again': 'دوبارہ کوشش کریں', 'Share': 'شیئر کریں', 'Copy link': 'لنک کاپی کریں', 'Link copied': 'لنک کاپی ہو گیا',
    'Invite': 'دعوت دیں', 'Invite friends': 'دوستوں کو بلائیں', 'Invite to a game': 'گیم کی دعوت دیں', 'Invite players': 'کھلاڑیوں کو بلائیں',
    'Players': 'کھلاڑی', 'Player': 'کھلاڑی', 'Game': 'گیم', 'Games': 'گیمز', 'You': 'آپ', 'Wins': 'جیت', 'Win': 'جیت', 'Roll': 'ڈائس پھینکیں',
    'Rules': 'قواعد', 'Rematch': 'دوبارہ میچ', 'Remove': 'ہٹائیں', 'Decline': 'انکار', 'Accept': 'قبول کریں', 'Add': 'شامل کریں', 'Cancel': 'منسوخ',
    'Create': 'بنائیں', 'Start': 'شروع کریں', 'Send': 'بھیجیں', 'Use': 'استعمال کریں', 'In use': 'استعمال میں', 'Claim': 'وصول کریں', 'Clear': 'صاف کریں',
    'Something went wrong': 'کچھ غلط ہو گیا', 'Not found': 'نہیں ملا', 'Live': 'لائیو', 'Live now': 'ابھی لائیو', 'Host': 'میزبان', 'All': 'سب',
    'Points': 'پوائنٹس', 'Pts': 'پوائنٹس', 'Best': 'بہترین', 'Avg': 'اوسط', 'None yet.': 'ابھی کچھ نہیں۔', 'No games yet.': 'ابھی کوئی گیم نہیں۔',
    'Searching…': 'تلاش ہو رہی ہے…', 'Joined': 'شامل ہو گئے', 'Requested': 'درخواست بھیجی', 'Opening profile…': 'پروفائل کھل رہی ہے…',
    // rooms and play
    'Room name': 'کمرے کا نام', 'Room code': 'کمرے کا کوڈ', 'Join room': 'کمرے میں شامل ہوں', 'Room closed': 'کمرہ بند ہو گیا',
    'Invite friends with this link': 'اس لنک سے دوستوں کو بلائیں', 'Waiting for friends to join…': 'دوستوں کا انتظار ہے…', 'Back to lobby': 'واپس لابی',
    'Loading your rooms…': 'آپ کے کمرے لوڈ ہو رہے ہیں…', 'No rooms yet. Create one and invite your friends.': 'ابھی کوئی کمرہ نہیں۔ ایک بنائیں اور دوستوں کو بلائیں۔',
    "Couldn't open the room": 'کمرہ نہیں کھل سکا', 'Check again': 'دوبارہ دیکھیں', 'Watching now': 'ابھی دیکھ رہے ہیں', 'Your turn': 'آپ کی باری',
    'Earlier games in this room': 'اس کمرے کی پچھلی گیمز', 'See full scorecard': 'پورا اسکور کارڈ دیکھیں', 'The host closed the room': 'میزبان نے کمرہ بند کر دیا',
    'Rematch asked. It starts when the host taps Rematch.': 'دوبارہ میچ کی درخواست بھیج دی۔ میزبان کے دبانے پر شروع ہوگا۔',
    'Computer players': 'کمپیوٹر کھلاڑی', 'Change rules': 'قواعد بدلیں', 'Play friends online': 'دوستوں سے آن لائن کھیلیں', 'Rolls each': 'ہر ایک کی باریاں',
    'Casual': 'عام', 'Looking for a player': 'کھلاڑی ڈھونڈ رہے ہیں', 'Finding the match…': 'میچ ڈھونڈ رہے ہیں…',
    // scorecard and replays
    'Loading scorecard…': 'اسکور کارڈ لوڈ ہو رہا ہے…', 'Scorecard not found': 'اسکور کارڈ نہیں ملا', 'Watch the replay': 'ری پلے دیکھیں', 'Share a clip': 'کلپ شیئر کریں',
    'Loading the replay…': 'ری پلے لوڈ ہو رہا ہے…', 'Replay not available': 'ری پلے دستیاب نہیں', 'Pause': 'روکیں', 'Play on': 'جاری رکھیں', 'From the start': 'شروع سے',
    'Make a clip': 'کلپ بنائیں', 'Your clip is ready': 'آپ کا کلپ تیار ہے', 'Share the clip': 'کلپ شیئر کریں', 'Save the clip': 'کلپ محفوظ کریں',
    'Send the scorecard link instead': 'اس کی بجائے اسکور کارڈ کا لنک بھیجیں', 'Share it': 'شیئر کریں',
    // profile and leaderboard
    'Remove photo': 'تصویر ہٹائیں', 'Save name': 'نام محفوظ کریں', 'Trophy cabinet': 'ٹرافی الماری', 'No tournaments played yet': 'ابھی کوئی ٹورنامنٹ نہیں کھیلا',
    'Badges': 'بیج', 'Records': 'ریکارڈ', 'Last games': 'آخری گیمز', 'Not played yet': 'ابھی نہیں کھیلا', 'Rank by': 'ترتیب',
    'Your wins': 'آپ کی جیت', 'Your win rate': 'آپ کی جیت کی شرح', 'Your best game': 'آپ کی بہترین گیم', 'All games': 'تمام گیمز', 'No wins yet. Next game!': 'ابھی کوئی جیت نہیں۔ اگلی گیم!',
    "Today's challenges": 'آج کے چیلنج', 'New ones every day': 'روز نئے', 'Name saved. New rooms will use it.': 'نام محفوظ ہو گیا۔',
    // settings
    'Appearance': 'ظاہری شکل', 'Light or dark': 'روشن یا گہرا', 'Same as phone': 'فون کے مطابق', 'Light': 'روشن', 'Dark': 'گہرا', 'Change your board': 'اپنا بورڈ بدلیں',
    'Sound and feel': 'آواز اور احساس', 'Sound pack': 'آواز کا پیک', 'Vibration': 'وائبریشن', 'Notifications': 'نوٹیفکیشن', 'Language': 'زبان',
    'On': 'آن', 'Off': 'آف', 'Classic': 'کلاسک', 'Stadium crowd': 'اسٹیڈیم کا شور', 'Quiet': 'خاموش',
    'Open the locker: dice, boards, frames and titles': 'لاکر کھولیں: ڈائس، بورڈ، فریم اور ٹائٹل',
    'Notifications are on': 'نوٹیفکیشن آن ہیں', 'Notifications are off': 'نوٹیفکیشن آف ہیں', 'Notifications were not allowed': 'نوٹیفکیشن کی اجازت نہیں ملی',
    // tournaments
    'New tournament': 'نیا ٹورنامنٹ', 'Create a tournament': 'ٹورنامنٹ بنائیں', 'Create tournament': 'ٹورنامنٹ بنائیں', 'Tournament name': 'ٹورنامنٹ کا نام',
    'Format': 'طرز', 'Champion': 'چیمپئن', 'Fixtures': 'میچ', 'Back to tournament': 'واپس ٹورنامنٹ', 'Delete tournament': 'ٹورنامنٹ ختم کریں',
    'Join tournament': 'ٹورنامنٹ میں شامل ہوں', 'My tournaments': 'میرے ٹورنامنٹ', 'Tournament code': 'ٹورنامنٹ کوڈ', 'Organiser': 'منتظم',
    'Start time': 'شروع ہونے کا وقت', 'Your match': 'آپ کا میچ', 'Play the bracket': 'براکٹ کھیلیں', 'Loading your tournaments…': 'آپ کے ٹورنامنٹ لوڈ ہو رہے ہیں…',
    "Couldn't open the tournament": 'ٹورنامنٹ نہیں کھل سکا', 'Tournament not found': 'ٹورنامنٹ نہیں ملا', 'Open the tournament page': 'ٹورنامنٹ کا صفحہ کھولیں',
    'All played': 'سب کھیل لیے', 'Your matches are done': 'آپ کے میچ ختم ہو گئے', 'Knocked out': 'باہر ہو گئے', "You're through": 'آپ اگلے مرحلے میں ہیں',
    'Waiting for the other match to finish': 'دوسرے میچ کے ختم ہونے کا انتظار', 'Waiting for the other matches to finish': 'باقی میچوں کے ختم ہونے کا انتظار',
    'Matches can be played in any order': 'میچ کسی بھی ترتیب میں کھیلے جا سکتے ہیں', 'Tap to watch every roll': 'ہر باری دیکھنے کے لیے دبائیں',
    'The draw is made. Good luck!': 'قرعہ اندازی ہو گئی۔ گڈ لک!', 'Start time saved': 'وقت محفوظ ہو گیا', 'Pick a date and time': 'تاریخ اور وقت چنیں',
    'Final': 'فائنل', 'Semi-final': 'سیمی فائنل', 'Quarter-final': 'کوارٹر فائنل', 'Draw': 'برابر',
    'Knockout': 'ناک آؤٹ', 'Round robin': 'راؤنڈ رابن', 'League': 'لیگ',
    // friends
    'Invitations': 'دعوتیں', 'Friend requests': 'دوستی کی درخواستیں', 'Your friends': 'آپ کے دوست', 'Your friend code': 'آپ کا فرینڈ کوڈ',
    'People you\'ve played with': 'جن کے ساتھ آپ کھیل چکے ہیں', 'Requests you sent': 'آپ کی بھیجی درخواستیں', 'View profile': 'پروفائل دیکھیں',
    'Remove friend': 'دوست ہٹائیں', 'Find more friends': 'مزید دوست ڈھونڈیں', 'Search for friends': 'دوست تلاش کریں', 'Go to Friends': 'دوستوں پر جائیں',
    'Add friend': 'دوست بنائیں', 'Accept friend request': 'دوستی قبول کریں', 'Friend request sent': 'دوستی کی درخواست بھیج دی', "You're already friends": 'آپ پہلے سے دوست ہیں',
    'Loading your friends…': 'آپ کے دوست لوڈ ہو رہے ہیں…', 'New friend request': 'نئی دوستی کی درخواست', 'Friend removed': 'دوست ہٹا دیا',
    // clubs
    'Start a club': 'کلب بنائیں', 'Join a club or start one': 'کلب میں شامل ہوں یا نیا بنائیں', 'Find a club': 'کلب ڈھونڈیں', 'No clubs found.': 'کوئی کلب نہیں ملا۔',
    'Invite members': 'ممبرز کو بلائیں', 'Club code': 'کلب کوڈ', 'Members': 'ممبرز', 'Owner': 'مالک', 'Make owner': 'مالک بنائیں', 'Club matches': 'کلب میچ',
    'Leave club': 'کلب چھوڑیں', 'My club': 'میرا کلب', 'Join club': 'کلب میں شامل ہوں', 'Club name': 'کلب کا نام', 'Emblem': 'نشان', 'Create club': 'کلب بنائیں',
    'Club match': 'کلب میچ', 'Create the match': 'میچ بنائیں', 'Club not found': 'کلب نہیں ملا',
    // chat and voice
    'Room chat': 'کمرے کی چیٹ', 'Stickers': 'اسٹیکر', 'Voice': 'آواز', 'No messages yet. Say hi, or send an emote.': 'ابھی کوئی پیغام نہیں۔ سلام کریں۔',
    'Joining voice…': 'وائس میں شامل ہو رہے ہیں…', 'You are in voice. Tap the mic to mute.': 'آپ وائس میں ہیں۔ خاموش کرنے کے لیے مائیک دبائیں۔', 'You left voice': 'آپ وائس سے نکل گئے',
    'Muted': 'خاموش', 'Mic on': 'مائیک آن', 'Speaker off': 'اسپیکر آف', 'Speaker on': 'اسپیکر آن',
    // ranked
    'Bronze': 'برونز', 'Silver': 'سلور', 'Gold': 'گولڈ', 'Diamond': 'ڈائمنڈ',
    // guests
    'Play as guest': 'مہمان کے طور پر کھیلیں', 'or': 'یا', 'No email needed. You can save your progress any time.': 'ای میل کی ضرورت نہیں۔ آپ کبھی بھی اپنی پیش رفت محفوظ کر سکتے ہیں۔',
    'Playing as a guest': 'مہمان کے طور پر کھیل رہے ہیں', 'Save your progress to keep it and unlock everything': 'اپنی پیش رفت محفوظ کریں تاکہ سب کچھ رہے اور سب کھل جائے',
    'Save ›': 'محفوظ کریں ›', 'Save your progress': 'اپنی پیش رفت محفوظ کریں', 'Save my progress': 'میری پیش رفت محفوظ کریں', 'Not now': 'ابھی نہیں',
    'Keep your coins, gems, level and looks': 'اپنے سکے، جواہر، لیول اور ڈیزائن رکھیں', 'Ranked, tournaments and clubs': 'رینکڈ، ٹورنامنٹ اور کلب',
    'Friends, a photo and coin tables': 'دوست، تصویر اور سکوں والی میزیں', 'Sign in on any phone': 'کسی بھی فون پر سائن ان کریں',
    'Send the link': 'لنک بھیجیں', 'Check your email': 'اپنی ای میل دیکھیں', 'I opened the link': 'میں نے لنک کھول لیا', 'Send it again': 'دوبارہ بھیجیں',
    'Use another email': 'دوسری ای میل استعمال کریں', 'Your progress is saved': 'آپ کی پیش رفت محفوظ ہو گئی', 'Later': 'بعد میں', 'Save password': 'پاس ورڈ محفوظ کریں',
    'Guest account. Your progress is only on this phone.': 'مہمان اکاؤنٹ۔ آپ کی پیش رفت صرف اس فون پر ہے۔',
    'Create your account': 'اپنا اکاؤنٹ بنائیں', 'You keep': 'آپ کے پاس رہے گا', 'You unlock': 'آپ کے لیے کھلے گا', 'Continue with Google': 'گوگل کے ساتھ جاری رکھیں', 'Use my email': 'میری ای میل استعمال کریں', 'Save with my email': 'میری ای میل سے محفوظ کریں', 'Send me the link': 'مجھے لنک بھیجیں', 'Change email': 'ای میل بدلیں', 'Set a password later': 'پاس ورڈ بعد میں رکھیں', 'Your progress is saved!': 'آپ کی پیش رفت محفوظ ہو گئی!', 'Sign out and lose it': 'سائن آؤٹ کریں اور کھو دیں', 'Save my progress first': 'پہلے میری پیش رفت محفوظ کریں', 'Create my account': 'میرا اکاؤنٹ بنائیں', 'Back to the menu': 'واپس مینو', 'Waiting for the link': 'لنک کا انتظار', 'Sign out of the guest?': 'مہمان سے سائن آؤٹ کریں؟', 'Done': 'ہو گیا', 'Find friends': 'دوست ڈھونڈیں', 'Play ranked': 'رینکڈ کھیلیں', 'Sign in to it': 'اس میں سائن ان کریں',
  };
  // Words that come with a number or a name.
  const PAT = [
    [/^(.+) sent you a friend request$/, '$1 نے آپ کو دوستی کی درخواست بھیجی'], [/^(.+) accepted your friend request$/, '$1 نے آپ کی دوستی کی درخواست قبول کر لی'],
    [/^(.+) invited you$/, '$1 نے آپ کو بلایا'], [/^Join the room (.+)$/, 'روم $1 میں شامل ہوں'], [/^Join the tournament (.+)$/, 'ٹورنامنٹ $1 میں شامل ہوں'],
    [/^(.+) starts in 10 minutes$/, '$1 دس منٹ میں شروع ہو گا'], [/^(.+) has finished$/, '$1 ختم ہو گیا'], [/^(.+) is the champion\.$/, '$1 چیمپئن ہے۔'],
    [/^(.+) against (.+)$/, '$1: مقابلہ $2 سے'], [/^Level (\d+) reward is waiting$/, 'لیول $1 کا انعام منتظر ہے'], [/^Season (.+) is over$/, 'سیزن $1 ختم ہو گیا'],
    [/^You finished #(\d+) with (\d+) points\.$/, 'آپ $2 پوائنٹس کے ساتھ #$1 پر رہے۔'], [/^You were removed from (.+)$/, 'آپ کو $1 سے نکال دیا گیا'], [/^You now own (.+)$/, 'اب $1 آپ کا ہے'],
    [/^(\d+) min ago$/, '$1 منٹ پہلے'], [/^(\d+) h ago$/, '$1 گھنٹے پہلے'], [/^Notifications, (\d+) unread$/, 'اطلاعات، $1 نہیں پڑھیں'],
    [/^You're #(\d+) of (\d+) in (.+)$/, '$3 میں آپ $2 میں سے #$1 ہیں'],
    [/^(\d+) days left$/, '$1 دن باقی'], [/^From (\d+) points$/, '$1 پوائنٹس سے'], [/^(.+) is over$/, '$1 ختم ہو گیا'],
    [/^(.+) is playing for (.+)$/, '$1، $2 کی جگہ کھیل رہا ہے'],
    [/^(\d+) of (\d+) want a rematch$/, '$2 میں سے $1 دوبارہ کھیلنا چاہتے ہیں'],
    [/^Round (\d+)$/, 'راؤنڈ $1'], [/^Matchday (\d+)$/, 'میچ ڈے $1'], [/^(\d+) players?$/, '$1 کھلاڑی'], [/^(\d+) games?$/, '$1 گیمز'],
    [/^Starts (.+)$/, 'شروع: $1'], [/^(.+)'s turn$/, '$1 کی باری'], [/^(.+) wins!?$/, '$1 جیت گئے!'], [/^(\d+) coins$/, '$1 سکے'],
    [/^(.+) won the pot$/, '$1 نے انعام جیتا'], [/^(.+) split the pot$/, '$1 نے انعام بانٹ لیا'], [/^Shared with (.+)$/, '$1 کے ساتھ بانٹا'],
    [/^Day (\d+)$/, 'دن $1'], [/^\+(\d+) XP$/, '+$1 XP']
  ];
  const orig = new WeakMap();           // the English, to put back
  const ATTR = ['placeholder', 'aria-label', 'title'];
  let lang = 'en', obs = null, font = false;
  // Changes made in the admin panel (App text): EN swaps English lines, URX adds to or replaces UR.
  let EN = {}, URX = {};
  const live = l => l === 'ur' || Object.keys(EN).length > 0;

  const tr = (en, l = lang) => {
    const k = en.trim(); if (!k) return null;
    let u;
    if (l === 'ur') {
      u = URX[k] || UR[k];
      if (!u) for (const [re, to] of PAT) if (re.test(k)) { const m = k.replace(re, to); if (m !== k) { u = m; break; } }
    } else u = EN[k];
    return u ? en.replace(k, u) : null;
  };
  const skip = el => !el || el.closest('script,style,textarea,input,canvas,code,[data-notr],.nm,.codebig');
  function textNode(n) {
    if (skip(n.parentElement)) return;
    if (!orig.has(n)) orig.set(n, n.nodeValue);
    const en = orig.get(n);
    if (n.nodeValue !== en && tr(en) !== n.nodeValue) { orig.set(n, n.nodeValue); }   // the app changed the text itself
    const u = tr(orig.get(n));
    if (u && n.nodeValue !== u) n.nodeValue = u;
  }
  function attrs(el) {
    for (const a of ATTR) {
      if (!el.hasAttribute(a)) continue;
      const key = 'data-en-' + a, cur = el.getAttribute(a);
      let en = el.getAttribute(key);
      if (en === null || (cur !== en && cur !== tr(en))) { en = cur; el.setAttribute(key, en); }
      const u = tr(en); if (u && cur !== u) el.setAttribute(a, u);
    }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1 || root.matches('script,style')) return;
    attrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? textNode(n) : attrs(n);
  }
  function restore(l) {
    if (!document.body) return;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) { if (orig.has(n)) { const en = orig.get(n); if (n.nodeValue === tr(en, l)) n.nodeValue = en; } }
      else for (const a of ATTR) { const en = n.getAttribute('data-en-' + a); if (en !== null) { n.setAttribute(a, en); n.removeAttribute('data-en-' + a); } }
    }
  }
  function loadFont() {
    if (font) return; font = true;
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Noto+Nastaliq+Urdu:wght@400;700&display=swap';
    document.head.appendChild(l);
  }
  function set(l) {
    const was = lang;
    if (obs) { obs.disconnect(); obs = null; restore(was); }
    lang = l === 'ur' ? 'ur' : 'en';
    document.documentElement.lang = lang;
    document.documentElement.classList.toggle('ur', lang === 'ur');
    if (!live(lang) || !document.body) return;
    if (lang === 'ur') loadFont();
    walk(document.body);
    obs = new MutationObserver(ms => {
      obs.disconnect();
      for (const m of ms) {
        if (m.type === 'characterData') textNode(m.target);
        else if (m.type === 'attributes') attrs(m.target);
        else m.addedNodes.forEach(walk);
      }
      obs.observe(document.body, OPTS);
    });
    obs.observe(document.body, OPTS);
  }
  const OPTS = {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR};
  // Takes the admin panel's text changes ({en: {English: new English}, ur: {English: Urdu}}) and redraws.
  function patch(t) {
    const en = (t && t.en) || {}, ur = (t && t.ur) || {};
    if (JSON.stringify(en) === JSON.stringify(EN) && JSON.stringify(ur) === JSON.stringify(URX)) return;
    if (obs) { obs.disconnect(); obs = null; restore(lang); }
    EN = en; URX = ur;
    if (document.body) set(lang); else addEventListener('DOMContentLoaded', () => set(lang));
  }
  window.I18N = {set, get: () => lang, tr, UR, patch};
  let saved = 'en'; try { saved = localStorage.getItem('gn_lang') || 'en'; } catch (e) {}
  if (saved === 'ur') { if (document.body) set('ur'); else addEventListener('DOMContentLoaded', () => set('ur')); }
})();
