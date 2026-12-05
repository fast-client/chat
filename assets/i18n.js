/**
 * Tiny i18n layer.
 * Each entry is [english, chinese]. English is the default language.
 * Usage: t('btn.send')  |  t('presence.online', { n: 3 })
 */

const DICT = {
  /* setup */
  'title.setup': ['One more step: add your Firebase config', '还差一步：填入 Firebase 配置'],
  'setup.body': [
    'Open assets/firebase-config.js, paste the web config from your Firebase console, then refresh.',
    '打开 assets/firebase-config.js，把 Firebase 控制台里的 web 配置粘进去，刷新即可。',
  ],
  'setup.note': [
    'Also enable Email/Password under Firebase Console → Authentication → Sign-in method.',
    '另外在 Firebase 控制台 → Authentication → 登录方式里启用「电子邮件/密码」。',
  ],

  /* auth screen */
  'auth.title': ['Sign in to chat', '登录后开始聊天'],
  'auth.sub': [
    'Use your email and password. First time here? Hit “Create account”.',
    '用邮箱 + 密码进入。第一次来就点「注册新账号」。',
  ],
  'label.email': ['Email', '邮箱'],
  'label.password': ['Password', '密码'],
  'ph.email': ['name@gmail.com', 'name@gmail.com'],
  'ph.password': ['At least 6 characters', '至少 6 个字符'],
  'btn.signin': ['Sign in', '登录'],
  'btn.signin.busy': ['Working…', '处理中…'],
  'btn.create': ['Create account', '注册新账号'],
  'btn.forgot': ['Forgot password?', '忘记密码？'],
  'title.login': ['Sign in · Fast Chat', '登录 · Fast Chat'],

  /* auth errors */
  'err.invalid.email': ['That email address looks wrong. Use name@example.com', '邮箱格式不对，要写成 name@example.com'],
  'err.missing.password': ['Please enter your password', '请输入密码'],
  'err.weak.password': ['Password is too short — at least 6 characters', '密码太短了，至少 6 位'],
  'err.email.in.use': ['This email is already registered — hit “Sign in”', '这个邮箱已经注册过了，点「登录」'],
  'err.user.notfound': ['No account for this email yet — hit “Create account”', '这个邮箱还没注册，点「注册」新建'],
  'err.wrong.password': ['Wrong password, try again', '密码不对，再试一次'],
  'err.invalid.credential': ['Email or password is incorrect', '邮箱或密码不对'],
  'err.too.many': ['Too many attempts — wait a few minutes', '试太多次了，等几分钟再试'],
  'err.network': ['Network problem — check your connection', '网络不通，检查一下网络'],
  'err.not.allowed': ['Email/Password sign-in is not enabled in the Firebase console yet', '后台还没打开「邮箱/密码」登录，去 Firebase 控制台开一下'],
  'err.signin.failed': ['Sign-in failed: {msg}', '登录失败：{msg}'],
  'err.unknown': ['unknown error', '未知错误'],
  'err.email.format': ['Enter a valid email address, e.g. name@gmail.com', '邮箱格式不对，要写成 name@gmail.com 这样'],
  'err.password.length': ['Password must be at least 6 characters', '密码至少 6 位'],
  'err.get.in': ['Could not get in — check that the database rules are published.', '进不去，检查一下数据库规则是不是已发布'],
  'err.load.messages': ['Could not load messages — check that the database rules are published.', '读不到消息，检查一下数据库规则有没有发布'],
  'err.reset.first': ['Type a valid email first, then tap “Forgot password?”', '先填一个正确的邮箱，再点忘记密码'],
  'reset.sent': ['Reset link sent to {email} — open it to set a new password.', '重置邮件已发到 {email}，去邮箱里点链接改密码'],

  /* chat shell */
  'rooms.label': ['ROOMS', '聊天室'],
  'btn.newroom': ['+', '＋'],
  'hint.newroom': ['New room', '新建聊天室'],
  'me.nickname': ['Nickname', '改昵称'],
  'me.signout': ['Sign out', '退出'],
  'status.title': ['Connection status', '连接状态'],
  'title.chat': ['Chat', '聊天'],
  'hint.rooms': ['Rooms', '聊天室列表'],
  'ph.input': ['Message…  (Enter to send, Shift+Enter for a new line)', '说点什么…（Enter 发送，Shift+Enter 换行）'],
  'btn.send': ['Send', '发送'],
  'hint.image': ['Send an image', '发送图片'],
  'hint.notify': ['New-message alerts', '新消息提醒'],
  'hint.share': ['Copy invite link', '复制邀请链接'],
  'alt.image': ['Image', '图片'],
  'alt.lightbox': ['Full size image', '大图'],

  /* status */
  'status.online': ['Connected', '已连接'],
  'status.connecting': ['Connecting…', '连接中…'],
  'status.offline': ['Disconnected — reconnecting…', '连接断开，正在重试…'],

  /* modals */
  'modal.name': ['Your nickname', '你的昵称'],
  'ph.name': ['What others see', '别人看到的名字'],
  'btn.random': ['Random', '随机一个'],
  'btn.cancel': ['Cancel', '取消'],
  'btn.save': ['Save', '保存'],
  'modal.room': ['New room', '新建聊天室'],
  'ph.room': ['e.g. late-night-builders', '例如：深夜摸鱼'],
  'btn.createjoin': ['Create & join', '创建并进入'],

  /* messages */
  'day.today': ['Today', '今天'],
  'day.yesterday': ['Yesterday', '昨天'],
  'msg.you': ['You', '我'],
  'msg.someone': ['Someone', '匿名'],
  'preview.image': ['[Image]', '[图片]'],
  'empty.title': ['No messages yet', '这里还没有消息'],
  'empty.sub': ['Be the first to say hi.', '发第一句，打个招呼吧。'],
  'room.none': ['No messages yet', '还没有人说话'],
  'room.lobby': ['Lobby', '大厅'],
  'presence.online': ['{n} online', '{n} 人在线'],
  'presence.alone': ['Just you here', '当前只有你'],
  'typing.one': ['{name} is typing…', '{name} 正在输入…'],
  'typing.many': ['{a}, {b} are typing…', '{a}、{b} 正在输入…'],

  /* toasts & notifications */
  'toast.processing': ['Processing image…', '图片处理中…'],
  'toast.image.failed': ['Image send failed: {msg}', '图片发送失败：{msg}'],
  'toast.try.again': ['please try again', '请重试'],
  'toast.too.large': ['Image is too large — try a smaller one', '图片太大，换一张小一点的'],
  'toast.send.failed': ['Send failed: {msg}', '发送失败：{msg}'],
  'toast.check.rules': ['check the database rules', '检查数据库规则'],
  'toast.max': ['Up to {n} characters', '最多 {n} 个字'],
  'toast.copied': ['Invite link copied', '邀请链接已复制'],
  'toast.create.failed': ['Could not create room: {msg}', '创建失败：{msg}'],
  'hint.notify.on': ['New-message alerts on', '新消息提醒已开启'],
  'hint.notify.off': ['Turn on new-message alerts', '开启新消息提醒'],
  'hint.notify.unsupported': ['This browser does not support notifications', '当前浏览器不支持系统通知'],
  'toast.notify.unsupported': ['This browser does not support system notifications; in-page toasts still work', '当前浏览器不支持系统通知，顶部弹窗仍然可用'],
  'toast.notify.on': ['Alerts on — you will be notified of new messages', '已开启：来新消息会弹通知'],
  'toast.notify.off': ['New-message alerts off', '已关闭新消息提醒'],
  'toast.notify.denied': ['Permission denied — in-page toasts still work', '未获得授权，页面内弹窗仍然可用'],

  /* settings */
  'settings.title': ['Settings', '设置'],
  'settings.lang': ['Language', '语言'],
  'btn.close': ['Close', '关闭'],
  'hint.settings': ['Settings', '设置'],
  'lang.label': ['中文', 'EN'],
  'lang.title': ['切换到中文', 'Switch to English'],
};

let current = 'en';

function readSaved() {
  try {
    return localStorage.getItem('fastchat.lang');
  } catch (e) {
    return null;
  }
}

function writeSaved(lang) {
  try {
    localStorage.setItem('fastchat.lang', lang);
  } catch (e) { /* storage blocked — language still switches for this page */ }
}

export function getLang() {
  return current;
}

export function initLang() {
  current = readSaved() === 'zh' ? 'zh' : 'en';
  return current;
}

export function setLang(lang) {
  current = lang === 'zh' ? 'zh' : 'en';
  writeSaved(current);
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
  return current;
}

export function toggleLang() {
  return setLang(current === 'zh' ? 'en' : 'zh');
}

export function t(key, vars) {
  const entry = DICT[key];
  let s = entry ? (current === 'zh' ? entry[1] : entry[0]) : key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
  return s;
}

/** Fill every element that carries data-i18n / data-i18n-ph / data-i18n-title. */
export function applyI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}