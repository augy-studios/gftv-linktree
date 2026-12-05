// The emails' words in the four GFTV languages. English is the source of
// truth and the fallback. Each email goes out in the account's own
// language (account.locale), English when it has none or one not listed.
//
// {placeholders} are filled in; a {count} picks the plural form by CLDR
// category (".one", ".other"), with ".other" as the fallback.

const en = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'Your sign-in code',
  'email.sign-in-heading': 'Sign-in code',
  'email.sign-in-reason': 'Someone is signing in to {site} as {username}.',
  'email.sign-in-button': 'Sign in',
  'email.reset-subject': 'Your password reset code',
  'email.reset-heading': 'Password reset code',
  'email.reset-reason': 'Someone asked to reset the password of the account {username} on {site}.',
  'email.reset-button': 'Reset my password',
  'email.confirm-subject': 'Confirm your email address',
  'email.confirm-heading': 'Confirm your email',
  'email.confirm-reason': 'Someone asked to confirm this address for the account {username} on {site}.',
  'email.confirm-button': 'Confirm my email',
  'email.code': 'Code: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'The button works only in the browser where you asked for this email. On any other device, type the code.',
  'email.expires.one': 'Both expire in {count} minute.',
  'email.expires.other': 'Both expire in {count} minutes.',
  'email.not-you': 'If this was not you, ignore this email and do not share the code. If you did not try to sign in, change your password.',
  'email.reset-notice-subject': 'Your password was reset',
  'email.reset-notice-heading': 'Password reset',
  'email.reset-notice': 'The password for your {app} account {username} was just reset, and every other device was signed out. If this was not you, reset it again now and check your second step.',
  'email.footer': '{app}, {site}',
};

const ms = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'Kod log masuk anda',
  'email.sign-in-heading': 'Kod log masuk',
  'email.sign-in-reason': 'Seseorang sedang log masuk ke {site} sebagai {username}.',
  'email.sign-in-button': 'Log masuk',
  'email.reset-subject': 'Kod tetapan semula kata laluan anda',
  'email.reset-heading': 'Kod tetapan semula kata laluan',
  'email.reset-reason': 'Seseorang meminta untuk menetapkan semula kata laluan akaun {username} di {site}.',
  'email.reset-button': 'Tetapkan semula kata laluan saya',
  'email.confirm-subject': 'Sahkan alamat e-mel anda',
  'email.confirm-heading': 'Sahkan e-mel anda',
  'email.confirm-reason': 'Seseorang meminta untuk mengesahkan alamat ini bagi akaun {username} di {site}.',
  'email.confirm-button': 'Sahkan e-mel saya',
  'email.code': 'Kod: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'Butang ini hanya berfungsi dalam pelayar tempat anda meminta e-mel ini. Pada peranti lain, masukkan kod.',
  'email.expires.other': 'Kedua-duanya tamat tempoh dalam {count} minit.',
  'email.not-you': 'Jika ini bukan anda, abaikan e-mel ini dan jangan kongsikan kod. Jika anda tidak cuba log masuk, tukar kata laluan anda.',
  'email.reset-notice-subject': 'Kata laluan anda telah ditetapkan semula',
  'email.reset-notice-heading': 'Kata laluan ditetapkan semula',
  'email.reset-notice': 'Kata laluan akaun {app} anda {username} baru sahaja ditetapkan semula, dan semua peranti lain telah dilog keluar. Jika ini bukan anda, tetapkan semula sekali lagi sekarang dan semak langkah kedua anda.',
  'email.footer': '{app}, {site}',
};

const ta = {
  'email.subject-code': '{subject}: {code}',
  'email.sign-in-subject': 'உங்கள் உள்நுழைவுக் குறியீடு',
  'email.sign-in-heading': 'உள்நுழைவுக் குறியீடு',
  'email.sign-in-reason': '{username} என்ற பெயரில் ஒருவர் {site}-இல் உள்நுழைகிறார்.',
  'email.sign-in-button': 'உள்நுழை',
  'email.reset-subject': 'உங்கள் கடவுச்சொல் மீட்டமைப்புக் குறியீடு',
  'email.reset-heading': 'கடவுச்சொல் மீட்டமைப்புக் குறியீடு',
  'email.reset-reason': '{site}-இல் உள்ள {username} கணக்கின் கடவுச்சொல்லை மீட்டமைக்க ஒருவர் கேட்டுள்ளார்.',
  'email.reset-button': 'என் கடவுச்சொல்லை மீட்டமை',
  'email.confirm-subject': 'உங்கள் மின்னஞ்சல் முகவரியை உறுதிப்படுத்தவும்',
  'email.confirm-heading': 'உங்கள் மின்னஞ்சலை உறுதிப்படுத்தவும்',
  'email.confirm-reason': '{site}-இல் உள்ள {username} கணக்கிற்காக இந்த முகவரியை உறுதிப்படுத்த ஒருவர் கேட்டுள்ளார்.',
  'email.confirm-button': 'என் மின்னஞ்சலை உறுதிப்படுத்து',
  'email.code': 'குறியீடு: {code}',
  'email.button-link': '{button}: {link}',
  'email.same-device': 'இந்த மின்னஞ்சலைக் கேட்ட உலாவியில் மட்டுமே இந்தப் பொத்தான் செயல்படும். வேறு எந்தச் சாதனத்திலும் குறியீட்டை உள்ளிடவும்.',
  'email.expires.one': 'இரண்டும் {count} நிமிடத்தில் காலாவதியாகும்.',
  'email.expires.other': 'இரண்டும் {count} நிமிடங்களில் காலாவதியாகும்.',
  'email.not-you': 'இது நீங்கள் இல்லையென்றால், இந்த மின்னஞ்சலைப் புறக்கணித்து, குறியீட்டைப் பகிர வேண்டாம். நீங்கள் உள்நுழைய முயலவில்லை என்றால், உங்கள் கடவுச்சொல்லை மாற்றவும்.',
  'email.reset-notice-subject': 'உங்கள் கடவுச்சொல் மீட்டமைக்கப்பட்டது',
  'email.reset-notice-heading': 'கடவுச்சொல் மீட்டமைக்கப்பட்டது',
  'email.reset-notice': 'உங்கள் {app} கணக்கு {username}-இன் கடவுச்சொல் இப்போதுதான் மீட்டமைக்கப்பட்டது, மற்ற எல்லாச் சாதனங்களிலிருந்தும் வெளியேற்றப்பட்டது. இது நீங்கள் இல்லையென்றால், இப்போதே மீண்டும் மீட்டமைத்து, உங்கள் இரண்டாவது படியைச் சரிபார்க்கவும்.',
  'email.footer': '{app}, {site}',
};

const zhSG = {
  'email.subject-code': '{subject}：{code}',
  'email.sign-in-subject': '你的登录验证码',
  'email.sign-in-heading': '登录验证码',
  'email.sign-in-reason': '有人正在以 {username} 的身份登录 {site}。',
  'email.sign-in-button': '登录',
  'email.reset-subject': '你的密码重置验证码',
  'email.reset-heading': '密码重置验证码',
  'email.reset-reason': '有人请求重置 {site} 上账户 {username} 的密码。',
  'email.reset-button': '重置我的密码',
  'email.confirm-subject': '确认你的电子邮箱地址',
  'email.confirm-heading': '确认你的电子邮箱',
  'email.confirm-reason': '有人请求为 {site} 上的账户 {username} 确认此邮箱地址。',
  'email.confirm-button': '确认我的电子邮箱',
  'email.code': '验证码：{code}',
  'email.button-link': '{button}：{link}',
  'email.same-device': '此按钮仅在你请求此邮件的浏览器中有效。在其他设备上，请输入验证码。',
  'email.expires.other': '两者均将在 {count} 分钟后失效。',
  'email.not-you': '如果这不是你本人的操作，请忽略此邮件，切勿分享验证码。如果你没有尝试登录，请更改密码。',
  'email.reset-notice-subject': '你的密码已被重置',
  'email.reset-notice-heading': '密码已重置',
  'email.reset-notice': '你的 {app} 账户 {username} 的密码刚刚已被重置，所有其他设备均已退出登录。如果这不是你本人的操作，请立即再次重置密码，并检查你的两步验证设置。',
  'email.footer': '{app}, {site}',
};

const TABLES = { en, 'zh-SG': zhSG, ms, ta };
const DEFAULT_LOCALE = 'en';

// One of the four codes, matched without regard to case, or English.
export function emailLocale(code) {
  if (typeof code === 'string') {
    const match = Object.keys(TABLES).find((each) => each.toLowerCase() === code.toLowerCase());
    if (match) {
      return match;
    }
  }
  return DEFAULT_LOCALE;
}

function lookup(locale, key) {
  const table = TABLES[locale];
  if (table && Object.prototype.hasOwnProperty.call(table, key)) {
    return table[key];
  }
  return undefined;
}

function interpolate(text, params) {
  return text.replace(/\{(\w+)\}/g, (whole, name) => {
    if (params && name in params) {
      return String(params[name]);
    }
    return whole;
  });
}

export function emailText(locale, key, params) {
  const code = emailLocale(locale);
  let chosen = key;
  if (params && typeof params.count === 'number') {
    const category = new Intl.PluralRules(code).select(params.count);
    if (lookup(code, `${key}.${category}`) !== undefined) {
      chosen = `${key}.${category}`;
    } else {
      chosen = `${key}.other`;
    }
  }
  let text = lookup(code, chosen);
  if (text === undefined) {
    text = lookup(DEFAULT_LOCALE, chosen);
  }
  if (text === undefined) {
    return key;
  }
  return interpolate(text, params);
}

// emailText with the language fixed: const say = translator('ms').
export function translator(locale) {
  const code = emailLocale(locale);
  return (key, params) => emailText(code, key, params);
}

// For tests: every language's strings.
export function allTables() {
  return TABLES;
}
