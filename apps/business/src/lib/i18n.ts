// English and Bahasa Melayu for the staff screens. The table is the staff web
// page's own (web repo: src/lib/staffI18n.ts), copied as is so both say the
// same words; app-only lines are added at the end of each language.
import * as SecureStore from 'expo-secure-store';
import { setChatLang } from '@/lib/chatText';
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type StaffLang = 'en' | 'ms';
const LANG_KEY = 'giokx.business.lang';


// Each entry maps a stable key → English / Malay string. Variable substitution is
// done with {n}-style placeholders so the caller does { n: 6 } and t() replaces.
const DICT = {
  en: {
    // Login
    'login.title':            'Staff Sign In',
    'login.subtitle':         'Enter your {n}-digit PIN to continue',
    'login.signingIn':        'Signing in…',
    'login.delete':           'Delete',
    'login.wrongUrlTitle':    'Use your business URL',
    'login.wrongUrlBody':     'Open the staff page on your business address (e.g. yourbusiness.com/staff) to sign in.',
    'login.expiredTitle':     'Staff app unavailable',
    'login.expiredBody':      "This business's subscription has expired, so the staff app is closed. Please ask your manager.",
    // Dashboard header
    'dashboard.jobs':         'Jobs',
    'dashboard.inProgress':   'In Progress',
    'dashboard.completed':    'Completed',
    // Setup guide — shown until the app is installed and alerts are on.
    'setup.title':        'Two quick steps',
    'setup.installTitle': 'Add to your home screen',
    'setup.installWhy':   'Open the app with one tap, full screen, like any other app.',
    'setup.installIos':   'Tap the Share button at the bottom of Safari, then "Add to Home Screen".',
    'setup.installAndr':  'Open the browser menu (⋮), then "Install app" or "Add to Home screen".',
    'setup.installDone':  'Installed',
    'setup.alertsTitle':  'Turn on job alerts',
    'setup.alertsWhy':    'Get a notification when a customer messages you, even with the phone locked.',
    'setup.alertsIos':    'Open the app from its home-screen icon first — iPhone only allows alerts there.',
    'setup.alertsBtn':    'Turn on alerts',
    'setup.alertsBusy':   'Turning on…',
    'setup.alertsDone':   'Alerts on',
    'setup.alertsDenied': 'Alerts are blocked for this app. Allow notifications for it in your phone settings, then come back.',
    'setup.alertsFailed': 'Could not turn alerts on. Try again in a moment.',
    'dashboard.logout':       'Logout',
    'nav.jobs':               'Jobs',
    'nav.chats':              'Chats',
    'dashboard.noJobs':       'No jobs on {date}.',
    'dashboard.today':        'Today',
    'dashboard.publicHoliday':'Public Holiday',
    'dashboard.holidayTagline':'Enjoy your day off',
    'dashboard.dayOff':       'Day Off',
    'dashboard.dayOffTagline':'You\'re off duty today',
    // An earlier day still has an open job, so today is locked.
    'dashboard.blockedTitle': 'Finish your earlier job first',
    'dashboard.blockedBody':  'Your job on {date} is not marked complete. Close it and today unlocks.',
    'dashboard.blockedGo':    'Go there',
    'dashboard.futureLocked': 'Upcoming work — you can start these on {date}.',
    // Job card sections
    'card.addons':            'Add-ons',
    'card.notes':             'Notes',
    'card.attachments':       'Attachments',
    'card.teamMembers':       'Team Members',
    'card.drivers':           'Drivers',
    'card.send':              'Send',
    'card.pickup':            'Pickup',
    'card.lobbyNote':         'Lobby / Guard Note',
    'card.payment':           'Payment',
    'card.balanceDue':        'Balance Due',
    // Job card chrome
    'card.arrived':           'Arrived',
    'card.started':           'Started',
    'card.completed':         'Completed',
    'card.teamTime':          'Team Time',
    'card.estDone':           'Est. done',
    'card.jobLength':         '({d} job)',
    'card.overEstimate':      '{m} over the estimate',
    'card.earlierThanEst':    '{m} earlier than estimate',
    'card.laterThanEst':      '{m} later than estimate',
    'card.onEstimate':        'Right on the estimate',
    'card.uploadPhoto':       'Upload photo',
    'card.uploading':         'Uploading…',
    'card.viewAttachment':    'View attachment {n}',
    'card.close':             'Close',
    'card.previous':          'Previous',
    'card.next':              'Next',
    'card.legSend':           'Send',
    'card.legPickup':         'Pick-up',
    'card.bookingAt':         'booking {time}',
    // Status labels
    'status.pending':         'Pending',
    'status.onTheWay':        'On The Way',
    'status.arrived':         'Arrived',
    'status.inProgress':      'In Progress',
    'status.done':            'Done',
    // Action button labels (team)
    'action.arrived':         'Arrived',
    'action.startJob':        'Start Job',
    'action.complete':        'Complete',
    'action.completeAt':      'Complete opens at {time} (1 hour after start)',
    'action.teamAhead':       'Your teammate already updated this job — showing the latest status.',
    'action.onTheWay':        'On The Way',
    'action.driverArrived':   'Arrived',
    // Overdue-job reminders (team only)
    'remind.start':           'Job should have started',
    'remind.finish':          'Job should have finished',
    'remind.pickup':          'Team finished – time to pick up',
    // Payment status labels
    'payment.paid':           'Paid',
    'payment.cash':           'Cash',
    'payment.unpaid':         'Unpaid',
    'payment.partial':        'Partial',
    'payment.refunded':       'Refunded',
    'payment.redemption':     'Redemption',
    'payment.package':        'Package',
    // On-site payment collection
    'collect.button':         'Collect payment · RM{amt}',
    'collect.byCard':         'Saved card · charged automatically when the job is done',
    'collect.title':          'Collect · RM{amt}',
    'collect.howPaying':      'How is the customer paying?',
    'collect.cash':           'Cash',
    'collect.bank':           'Bank transfer',
    'collect.cancel':         'Cancel',
    'collect.back':           'Back',
    'collect.cashTitle':      'Cash payment · RM{amt}',
    'collect.cashHint':       'Take a photo of the cash — it’s recorded as paid (cash).',
    'collect.takePhoto':      'Take photo & confirm',
    'collect.recording':      'Recording…',
    'collect.bankTitle':      'Bank transfer · RM{amt}',
    'collect.qrLoading':      'Generating QR…',
    'collect.qrHint':         'Ask the customer to scan this DuitNow QR with their banking app to pay RM{amt}.',
    'collect.staticHint':     'Ask the customer to scan this QR / transfer RM{amt}, then take a photo of their payment proof.',
    'collect.qrWaiting':      'Waiting for payment…',
    'collect.qrPaid':         'Payment received',
    'collect.qrSandbox':      'Sandbox: tap to simulate payment',
    'collect.loadingBank':    'Loading bank details…',
    'collect.bankLabelBank':  'Bank',
    'collect.bankLabelName':  'Name',
    'collect.bankLabelAccount': 'Account',
    'collect.noBank':         'No bank details set — add them in Settings → Team.',
    'collect.bankHint':       'Ask the customer to transfer RM{amt}, then take a photo of their payment proof.',
    'collect.proofPhoto':     'Photo of proof & confirm',
    'collect.errRecord':      'Could not record payment',
    'collect.errBank':        'Could not load bank details',
    // Misc
    'misc.failedUpdate':      'Failed to update',
    'misc.uploadFailed':      'Upload failed',
    // App only
    'app.tagline':            'Your jobs for the day, in one place.',
    'app.company':            'Company',
    'app.companyHint':        'The address of your company’s staff page.',
    'app.continue':           'Continue',
    'app.enterCompany':       'Enter your company’s GiokX address',
    'app.noCompany':          'No company found at that address. Check with your manager.',
    'app.offline':            'No connection. Try again once you’re online.',
    'app.offlineList':        'No connection. Showing what was last loaded.',
    'app.wrongPin':           'Wrong PIN',
    'app.logoutAsk':          'Log out?',
    'app.logoutBody':         'You’ll need your PIN to sign in again.',
    'app.cancel':             'Cancel',
    'app.waiting':            '{n} update(s) waiting to send — they go through when you’re back online.',
    'app.waitingCard':        'Waiting for signal: sends by itself.',
    'app.roleCleaner':        'Team Member',
    'app.roleDriver':         'Driver',
    'app.holiday':            'Public Holiday',
    'app.chatsSoon':          'Chats are coming to the app next. For now, use the chat on the staff web page.',
  },
  ms: {
    'login.title':            'Log Masuk Pekerja',
    'login.subtitle':         'Masukkan PIN {n} digit untuk meneruskan',
    'login.signingIn':        'Sedang log masuk…',
    'login.delete':           'Padam',
    'login.wrongUrlTitle':    'Guna URL perniagaan anda',
    'login.wrongUrlBody':     'Buka halaman pekerja di alamat perniagaan anda (cth. yourbusiness.com/staff) untuk log masuk.',
    'login.expiredTitle':     'Aplikasi pekerja tidak tersedia',
    'login.expiredBody':      'Langganan perniagaan ini telah tamat, jadi aplikasi pekerja ditutup. Sila tanya pengurus anda.',
    'dashboard.jobs':         'Tugasan',
    'dashboard.inProgress':   'Sedang Berjalan',
    'dashboard.completed':    'Selesai',
    // Panduan persediaan — dipaparkan sehingga app dipasang dan peringatan dihidupkan.
    'setup.title':        'Dua langkah ringkas',
    'setup.installTitle': 'Tambah ke skrin utama',
    'setup.installWhy':   'Buka app dengan satu sentuhan, skrin penuh, seperti app lain.',
    'setup.installIos':   'Tekan butang Share di bawah Safari, kemudian "Add to Home Screen".',
    'setup.installAndr':  'Buka menu pelayar (⋮), kemudian "Install app" atau "Add to Home screen".',
    'setup.installDone':  'Sudah dipasang',
    'setup.alertsTitle':  'Hidupkan peringatan kerja',
    'setup.alertsWhy':    'Terima pemberitahuan apabila pelanggan menghantar mesej, walaupun telefon berkunci.',
    'setup.alertsIos':    'Buka app dari ikon skrin utama dahulu — iPhone hanya benarkan peringatan di situ.',
    'setup.alertsBtn':    'Hidupkan peringatan',
    'setup.alertsBusy':   'Menghidupkan…',
    'setup.alertsDone':   'Peringatan dihidupkan',
    'setup.alertsDenied': 'Peringatan disekat untuk app ini. Benarkan pemberitahuan dalam tetapan telefon, kemudian kembali.',
    'setup.alertsFailed': 'Tidak dapat menghidupkan peringatan. Cuba sebentar lagi.',
    'dashboard.logout':       'Log Keluar',
    'nav.jobs':               'Tugasan',
    'nav.chats':              'Sembang',
    'dashboard.noJobs':       'Tiada tugasan pada {date}.',
    'dashboard.today':        'Hari Ini',
    'dashboard.publicHoliday':'Cuti Umum',
    'dashboard.holidayTagline':'Selamat berehat',
    'dashboard.dayOff':       'Cuti',
    'dashboard.dayOffTagline':'Anda bercuti hari ini',
    'dashboard.blockedTitle': 'Selesaikan tugasan terdahulu dahulu',
    'dashboard.blockedBody':  'Tugasan anda pada {date} belum ditanda selesai. Tandakan selesai untuk membuka hari ini.',
    'dashboard.blockedGo':    'Pergi ke sana',
    'dashboard.futureLocked': 'Tugasan akan datang — anda boleh mula pada {date}.',
    'card.addons':            'Tambahan',
    'card.notes':             'Nota',
    'card.attachments':       'Lampiran',
    'card.teamMembers':       'Ahli Pasukan',
    'card.drivers':           'Pemandu',
    'card.send':              'Hantar',
    'card.pickup':            'Ambil',
    'card.lobbyNote':         'Nota Lobi / Pengawal',
    'card.payment':           'Pembayaran',
    'card.balanceDue':        'Baki Tertunggak',
    'card.arrived':           'Tiba',
    'card.started':           'Bermula',
    'card.completed':         'Selesai',
    'card.teamTime':          'Masa Pasukan',
    'card.estDone':           'Anggaran siap',
    'card.jobLength':         '(kerja {d})',
    'card.overEstimate':      '{m} melebihi anggaran',
    'card.earlierThanEst':    '{m} lebih awal dari anggaran',
    'card.laterThanEst':      '{m} lewat dari anggaran',
    'card.onEstimate':        'Tepat pada anggaran',
    'card.uploadPhoto':       'Muat naik foto',
    'card.uploading':         'Sedang muat naik…',
    'card.viewAttachment':    'Lihat lampiran {n}',
    'card.close':             'Tutup',
    'card.previous':          'Sebelumnya',
    'card.next':              'Seterusnya',
    'card.legSend':           'Hantar',
    'card.legPickup':         'Ambil',
    'card.bookingAt':         'tempahan {time}',
    'status.pending':         'Belum',
    'status.onTheWay':        'Dalam Perjalanan',
    'status.arrived':         'Sampai',
    'status.inProgress':      'Sedang Berjalan',
    'status.done':            'Selesai',
    'action.arrived':         'Sampai',
    'action.startJob':        'Mula Kerja',
    'action.complete':        'Selesaikan',
    'action.completeAt':      'Selesaikan dibuka pada {time} (1 jam selepas mula)',
    'action.teamAhead':       'Rakan sepasukan sudah kemas kini kerja ini — status terkini ditunjukkan.',
    'action.onTheWay':        'Dalam Perjalanan',
    'action.driverArrived':   'Sampai',
    // Peringatan kerja lewat (ahli pasukan sahaja)
    'remind.start':           'Kerja sepatutnya sudah bermula',
    'remind.finish':          'Kerja sepatutnya sudah selesai',
    'remind.pickup':          'Pasukan sudah siap – masa untuk ambil',
    'payment.paid':           'Sudah Bayar',
    'payment.cash':           'Tunai',
    'payment.unpaid':         'Belum Bayar',
    'payment.partial':        'Sebahagian',
    'payment.refunded':       'Dipulangkan',
    'payment.redemption':     'Tebusan',
    'payment.package':        'Pakej',
    // Kutipan bayaran di lokasi
    'collect.button':         'Terima bayaran · RM{amt}',
    'collect.byCard':         'Kad tersimpan · dicaj secara automatik apabila kerja selesai',
    'collect.title':          'Terima · RM{amt}',
    'collect.howPaying':      'Bagaimana pelanggan membayar?',
    'collect.cash':           'Tunai',
    'collect.bank':           'Pindahan bank',
    'collect.cancel':         'Batal',
    'collect.back':           'Kembali',
    'collect.cashTitle':      'Bayaran tunai · RM{amt}',
    'collect.cashHint':       'Ambil gambar tunai — ia direkodkan sebagai dibayar (tunai).',
    'collect.takePhoto':      'Ambil gambar & sahkan',
    'collect.recording':      'Merekod…',
    'collect.bankTitle':      'Pindahan bank · RM{amt}',
    'collect.qrLoading':      'Menjana QR…',
    'collect.qrHint':         'Minta pelanggan mengimbas QR DuitNow ini dengan aplikasi bank mereka untuk membayar RM{amt}.',
    'collect.staticHint':     'Minta pelanggan mengimbas QR / memindahkan RM{amt}, kemudian ambil gambar bukti bayaran mereka.',
    'collect.qrWaiting':      'Menunggu pembayaran…',
    'collect.qrPaid':         'Bayaran diterima',
    'collect.qrSandbox':      'Sandbox: ketik untuk simulasi bayaran',
    'collect.loadingBank':    'Memuatkan maklumat bank…',
    'collect.bankLabelBank':  'Bank',
    'collect.bankLabelName':  'Nama',
    'collect.bankLabelAccount': 'Akaun',
    'collect.noBank':         'Tiada maklumat bank — tambah di Tetapan → Pasukan.',
    'collect.bankHint':       'Minta pelanggan memindahkan RM{amt}, kemudian ambil gambar bukti bayaran mereka.',
    'collect.proofPhoto':     'Gambar bukti & sahkan',
    'collect.errRecord':      'Tidak dapat merekod bayaran',
    'collect.errBank':        'Tidak dapat memuatkan maklumat bank',
    'misc.failedUpdate':      'Gagal mengemas kini',
    'misc.uploadFailed':      'Muat naik gagal',
    'app.tagline':            'Kerja anda untuk hari ini, di satu tempat.',
    'app.company':            'Syarikat',
    'app.companyHint':        'Alamat halaman staf syarikat anda.',
    'app.continue':           'Teruskan',
    'app.enterCompany':       'Masukkan alamat GiokX syarikat anda',
    'app.noCompany':          'Tiada syarikat di alamat itu. Semak dengan pengurus anda.',
    'app.offline':            'Tiada sambungan. Cuba lagi apabila dalam talian.',
    'app.offlineList':        'Tiada sambungan. Menunjukkan data terakhir.',
    'app.wrongPin':           'PIN salah',
    'app.logoutAsk':          'Log keluar?',
    'app.logoutBody':         'Anda perlu PIN untuk log masuk semula.',
    'app.cancel':             'Batal',
    'app.waiting':            '{n} kemas kini menunggu dihantar — akan dihantar apabila dalam talian.',
    'app.waitingCard':        'Menunggu isyarat: akan dihantar sendiri.',
    'app.roleCleaner':        'Ahli Pasukan',
    'app.roleDriver':         'Pemandu',
    'app.holiday':            'Cuti Umum',
    'app.chatsSoon':          'Sembang akan datang ke aplikasi tidak lama lagi. Buat masa ini, gunakan sembang di halaman web staf.',
  },
} as const;

export type StaffTKey = keyof (typeof DICT)['en'];
type T = (key: StaffTKey, vars?: Record<string, string | number>) => string;

interface LangCtx { lang: StaffLang; setLang: (l: StaffLang) => void; t: T }
const Ctx = createContext<LangCtx | null>(null);

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<StaffLang>('en');
  useEffect(() => {
    SecureStore.getItemAsync(LANG_KEY).then((v) => { if (v === 'ms' || v === 'en') setLangState(v); }).catch(() => {});
  }, []);
  const setLang = useCallback((l: StaffLang) => {
    setLangState(l);
    SecureStore.setItemAsync(LANG_KEY, l).catch(() => {});
  }, []);
  useEffect(() => { setChatLang(lang); }, [lang]);
  const value = useMemo<LangCtx>(() => ({
    lang,
    setLang,
    t: (key, vars) => {
      const raw: string = (DICT[lang] as Record<string, string>)[key] ?? DICT.en[key] ?? key;
      return vars ? raw.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`)) : raw;
    },
  }), [lang, setLang]);
  return createElement(Ctx.Provider, { value }, children);
}

export function useT() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useT outside LangProvider');
  return v;
}

/** Locale tag for dates in the chosen language. */
/** A line outside the app's screens (lib/backgroundJobs), no provider. */
export const staffText = (lang: StaffLang, key: StaffTKey): string =>
  (DICT[lang] as Record<string, string>)[key] ?? DICT.en[key] ?? key;

export const dateLocale = (lang: StaffLang) => (lang === 'ms' ? 'ms-MY' : 'en-MY');
