import { i18n, t } from '../i18n/i18n';
import { el, clear } from './dom';

type HelpLocale = 'en' | 'fa';

interface HelpPage {
  titleEn: string;
  titleFa: string;
  icon: string;
  sections: HelpSection[];
}

interface HelpSection {
  headEn: string;
  headFa: string;
  bodyEn: string;
  bodyFa: string;
  items?: HelpItem[];
}

interface HelpItem {
  iconHtml: string;
  nameEn: string;
  nameFa: string;
  descEn: string;
  descFa: string;
}

function tx(en: string, fa: string, locale: HelpLocale): string {
  return locale === 'fa' ? fa : en;
}

function loc(): HelpLocale {
  return i18n.locale === 'fa' ? 'fa' : 'en';
}

const PAGES: HelpPage[] = [
  // ── Page 1: Introduction ──────────────────────────────────────────────────
  {
    titleEn: 'Introduction',
    titleFa: 'آشنایی با بازی',
    icon: pageIconIntro(),
    sections: [
      {
        headEn: 'What is AUREXIS?',
        headFa: 'AUREXIS چیست؟',
        bodyEn:
          'AUREXIS is a real-world grand strategy game. You take command of a nation — managing its economy, armed forces, diplomacy and research — across a live simulation of the entire globe. Every country, region and city exists at its true location; resources are finite and wars have consequences.',
        bodyFa:
          'AUREXIS یک بازی استراتژی کلان است که در دنیای واقعی جریان دارد. شما فرماندهی یک کشور را به عهده می‌گیرید — اقتصاد، نیروهای مسلح، دیپلماسی و تحقیقات آن را مدیریت می‌کنید — در یک شبیه‌سازی زنده از کل کره زمین. هر کشور، منطقه و شهر در موقعیت واقعی خود قرار دارد؛ منابع محدودند و جنگ‌ها پیامد دارند.',
      },
      {
        headEn: 'How to start a campaign',
        headFa: 'چطور کمپین شروع کنیم',
        bodyEn:
          '1. Tap "New campaign" on the main menu.\n2. Browse the country list, search by name or filter by government type.\n3. Tap a country to preview its military, economy and starting position.\n4. Tap "Start campaign" to begin.\n\nYou can save at any time and load any slot from the main menu.',
        bodyFa:
          '۱. روی «کمپین جدید» در منوی اصلی ضربه بزنید.\n۲. لیست کشورها را مرور کنید، با نام جستجو کنید یا بر اساس نوع حکومت فیلتر کنید.\n۳. برای پیش‌نمایش ارتش، اقتصاد و موقعیت شروع روی یک کشور ضربه بزنید.\n۴. برای شروع روی «شروع کمپین» ضربه بزنید.\n\nمی‌توانید در هر زمان ذخیره کنید و هر اسلات را از منوی اصلی بارگذاری کنید.',
      },
      {
        headEn: 'The simulation clock',
        headFa: 'ساعت شبیه‌سازی',
        bodyEn:
          'The game runs in real time at four selectable speeds (1×, 2×, 4×, 8×). The date and clock appear in the top bar. Each calendar day, income arrives, units consume fuel and ammunition, and research progresses. Pausing stops the clock but lets you issue orders, review maps and queue production.',
        bodyFa:
          'بازی در زمان واقعی با چهار سرعت قابل انتخاب (۱×، ۲×، ۴×، ۸×) اجرا می‌شود. تاریخ و ساعت در نوار بالا نمایش داده می‌شود. هر روز تقویمی، درآمد می‌رسد، یونیت‌ها سوخت و مهمات مصرف می‌کنند و پژوهش پیشرفت می‌کند. مکث کردن ساعت را متوقف می‌کند ولی به شما اجازه می‌دهد دستورات صادر کنید، نقشه را بررسی کنید و صف تولید را مدیریت کنید.',
      },
    ],
  },

  // ── Page 2: Controls ──────────────────────────────────────────────────────
  {
    titleEn: 'Controls',
    titleFa: 'کنترل‌ها',
    icon: pageIconControls(),
    sections: [
      {
        headEn: 'Touch gestures',
        headFa: 'حرکات لمسی',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: gestureTap(), nameEn: 'Tap', nameFa: 'ضربه', descEn: 'Select a unit, city or region. Tap empty sea or land to deselect.', descFa: 'انتخاب یونیت، شهر یا منطقه. ضربه روی دریا یا زمین خالی برای لغو انتخاب.' },
          { iconHtml: gestureLong(), nameEn: 'Long press', nameFa: 'نگه داشتن', descEn: 'Open the inspect panel for the region under the finger.', descFa: 'باز کردن پنل بازرسی برای منطقه زیر انگشت.' },
          { iconHtml: gestureDrag(), nameEn: 'Drag', nameFa: 'کشیدن', descEn: 'Pan the map. Works in any direction, any speed.', descFa: 'جابه‌جایی نقشه. در هر جهت و سرعتی کار می‌کند.' },
          { iconHtml: gesturePinch(), nameEn: 'Pinch', nameFa: 'نزدیک/دور کردن', descEn: 'Zoom in or out. Drag the midpoint while pinching to pan simultaneously.', descFa: 'بزرگنمایی یا کوچک‌نمایی. کشیدن نقطه میانی حین نزدیک کردن انگشتان برای حرکت همزمان.' },
          { iconHtml: gestureMinimap(), nameEn: 'Minimap tap', nameFa: 'ضربه روی مینی‌مپ', descEn: 'Jump the camera to any point on the globe.', descFa: 'پریدن دوربین به هر نقطه‌ای از کره زمین.' },
        ],
      },
      {
        headEn: 'Keyboard shortcuts',
        headFa: 'میانبرهای صفحه‌کلید',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: kbdKey('Space'), nameEn: 'Space', nameFa: 'Space', descEn: 'Pause or resume the simulation.', descFa: 'مکث یا ادامه شبیه‌سازی.' },
          { iconHtml: kbdKey('1–4'), nameEn: '1 / 2 / 3 / 4', nameFa: '۱ / ۲ / ۳ / ۴', descEn: 'Set game speed to 1×, 2×, 4× or 8×.', descFa: 'تنظیم سرعت بازی به ۱×، ۲×، ۴× یا ۸×.' },
          { iconHtml: kbdKey('Esc'), nameEn: 'Escape', nameFa: 'Escape', descEn: 'Open the in-game main menu without quitting.', descFa: 'باز کردن منوی اصلی داخل بازی بدون خروج.' },
          { iconHtml: kbdKey('~'), nameEn: '~ (tilde)', nameFa: '~ (tilde)', descEn: 'Toggle the developer debug overlay.', descFa: 'نمایش/پنهان کردن پنل اشکال‌زدایی توسعه‌دهنده.' },
        ],
      },
      {
        headEn: 'Issuing orders',
        headFa: 'صدور دستورات',
        bodyEn:
          'Select one or more units with a tap (or box-select on desktop). The command bar at the bottom changes to show available orders: Move, Attack, Patrol, Hold, Recon. Tap an order button, then tap the destination on the map. The route is previewed before you confirm.',
        bodyFa:
          'یک یا چند یونیت را با ضربه انتخاب کنید (یا در دسکتاپ با انتخاب کادر). نوار فرمان در پایین تغییر می‌کند تا دستورات موجود را نشان دهد: حرکت، حمله، گشت‌زنی، توقف، شناسایی. روی دکمه دستور ضربه بزنید، سپس روی مقصد روی نقشه ضربه بزنید. مسیر قبل از تأیید پیش‌نمایش می‌شود.',
      },
    ],
  },

  // ── Page 3: Units ─────────────────────────────────────────────────────────
  {
    titleEn: 'Units',
    titleFa: 'واحدهای نظامی',
    icon: pageIconUnits(),
    sections: [
      {
        headEn: 'Ground forces',
        headFa: 'نیروهای زمینی',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: unitIconMBT(), nameEn: 'Main Battle Tank', nameFa: 'تانک اصلی نبرد', descEn: 'Highest armour and firepower. Needs roads and constant fuel. Vulnerable to aircraft and anti-tank missiles.', descFa: 'بیشترین زره و آتش. به جاده و سوخت مداوم نیاز دارد. در برابر هواپیما و موشک ضدزره آسیب‌پذیر است.' },
          { iconHtml: unitIconIFV(), nameEn: 'Infantry / IFV', nameFa: 'پیاده‌نظام / خودروی رزمی', descEn: 'Versatile, low cost, can hold terrain. Infantry can enter forests and cities; IFVs provide fire support.', descFa: 'همه‌کاره، کم‌هزینه، می‌تواند زمین را حفظ کند. پیاده‌نظام می‌تواند وارد جنگل و شهر شود؛ خودروهای رزمی پشتیبانی آتش فراهم می‌کنند.' },
          { iconHtml: unitIconArt(), nameEn: 'Artillery / MLRS', nameFa: 'توپخانه / موشک', descEn: 'Long-range indirect fire. Must stop to fire; cannot defend itself in close combat.', descFa: 'آتش غیرمستقیم برد بلند. باید برای شلیک متوقف شود؛ نمی‌تواند در نبرد نزدیک از خود دفاع کند.' },
          { iconHtml: unitIconSAM(), nameEn: 'SAM battery', nameFa: 'باتری موشک ضدهوایی', descEn: 'Essential for air defence. Keep behind your front line and pair with radar for maximum coverage.', descFa: 'برای دفاع هوایی ضروری است. پشت خط مقدم نگه دارید و با رادار ترکیب کنید برای بیشترین پوشش.' },
        ],
      },
      {
        headEn: 'Air forces',
        headFa: 'نیروهای هوایی',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: unitIconFighter(), nameEn: 'Fighter / Multirole', nameFa: 'جنگنده / چندنقشه', descEn: 'Wins air superiority. Without air cover your ground units are exposed to enemy bombers and attack aircraft.', descFa: 'برتری هوایی را به دست می‌آورد. بدون پوشش هوایی، یونیت‌های زمینی شما در معرض بمب‌افکن‌ها و هواپیماهای حمله دشمن قرار می‌گیرند.' },
          { iconHtml: unitIconBomber(), nameEn: 'Bomber / Attack aircraft', nameFa: 'بمب‌افکن / هواپیمای حمله', descEn: 'Strikes ground and naval targets. Needs fighter escort or SAM suppression before safe operation.', descFa: 'به اهداف زمینی و دریایی حمله می‌کند. قبل از عملیات ایمن به همراهی جنگنده یا سرکوب موشک ضدهوایی نیاز دارد.' },
          { iconHtml: unitIconAWACS(), nameEn: 'AWACS / Recon', nameFa: 'آواکس / شناسایی', descEn: 'Extends detection range far beyond ground sensors. Unlocked by the Air Superiority research tree.', descFa: 'برد تشخیص را بسیار فراتر از حسگرهای زمینی گسترش می‌دهد. با درخت پژوهش برتری هوایی باز می‌شود.' },
        ],
      },
      {
        headEn: 'Naval forces',
        headFa: 'نیروهای دریایی',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: unitIconDestroyer(), nameEn: 'Destroyer / Frigate', nameFa: 'ناوشکن / فریگیت', descEn: 'Anti-ship and anti-air escort. Requires a naval base in an adjacent coastal region.', descFa: 'همراهی ضدکشتی و ضدهوایی. به یک پایگاه دریایی در منطقه ساحلی مجاور نیاز دارد.' },
          { iconHtml: unitIconCarrier(), nameEn: 'Aircraft carrier', nameFa: 'ناو هواپیمابر', descEn: 'Mobile airbase. Allows fighters and strike aircraft to operate far from your coastline.', descFa: 'پایگاه هوایی متحرک. به جنگنده‌ها و هواپیماهای حمله اجازه می‌دهد دور از ساحل شما عمل کنند.' },
        ],
      },
    ],
  },

  // ── Page 4: Resources ─────────────────────────────────────────────────────
  {
    titleEn: 'Resources',
    titleFa: 'منابع',
    icon: pageIconResources(),
    sections: [
      {
        headEn: 'The six strategic resources',
        headFa: 'شش منبع راهبردی',
        bodyEn: '',
        bodyFa: '',
        items: [
          { iconHtml: resIconMoney(), nameEn: 'Treasury', nameFa: 'خزانه', descEn: 'The common currency for all production and research. Grows from taxes and trade agreements; shrinks from wages, purchases and sanctions.', descFa: 'ارز مشترک برای تمام تولید و پژوهش. از مالیات و قراردادهای تجاری رشد می‌کند؛ از دستمزدها، خریدها و تحریم‌ها کاهش می‌یابد.' },
          { iconHtml: resIconFuel(), nameEn: 'Fuel', nameFa: 'سوخت', descEn: 'Consumed every day by vehicles, aircraft and ships. Build refineries and unlock fuel efficiency research to reduce consumption.', descFa: 'هر روز توسط وسایل نقلیه، هواپیماها و کشتی‌ها مصرف می‌شود. برای کاهش مصرف پالایشگاه بسازید و پژوهش کارایی سوخت را باز کنید.' },
          { iconHtml: resIconAmmo(), nameEn: 'Ammunition', nameFa: 'مهمات', descEn: 'Finite; units carry a magazine that depletes in combat. Resupply depots keep front-line units effective. Stockpile before a major offensive.', descFa: 'محدود؛ یونیت‌ها در نبرد یک خشاب حمل می‌کنند که خالی می‌شود. انبارهای تأمین مجدد یونیت‌های خط مقدم را مؤثر نگه می‌دارند. قبل از یک تهاجم بزرگ ذخیره کنید.' },
          { iconHtml: resIconIndustry(), nameEn: 'Industrial capacity', nameFa: 'ظرفیت صنعتی', descEn: 'The build speed of your factories. Each industrial plant in a city adds to the national pool. Losing industrial cities dramatically slows production.', descFa: 'سرعت ساخت کارخانه‌های شما. هر کارخانه صنعتی در یک شهر به مجموع ملی اضافه می‌کند. از دست دادن شهرهای صنعتی تولید را به شدت کند می‌کند.' },
          { iconHtml: resIconManpower(), nameEn: 'Manpower', nameFa: 'نیروی انسانی', descEn: 'Required for infantry and unit replacements. Regenerates slowly from population. High casualties or occupation reduce the pool.', descFa: 'برای پیاده‌نظام و جایگزینی یونیت‌ها لازم است. به آرامی از جمعیت بازیابی می‌شود. تلفات زیاد یا اشغال، مجموع را کاهش می‌دهد.' },
          { iconHtml: resIconPop(), nameEn: 'Population', nameFa: 'جمعیت', descEn: 'The long-term cap on manpower and economic output. Grows with stability; shrinks with prolonged war, starvation and bombing.', descFa: 'سقف بلندمدت نیروی انسانی و خروجی اقتصادی. با ثبات رشد می‌کند؛ با جنگ طولانی، قحطی و بمباران کاهش می‌یابد.' },
        ],
      },
      {
        headEn: 'Resource tips',
        headFa: 'نکات منابع',
        bodyEn:
          'Watch the daily income vs. expenses line in the top bar. Running a deficit is sustainable only briefly — your readiness declines once the treasury hits zero.\n\nCapturing enemy cities with working factories is usually faster than building new ones. Prioritise intact industrial centres over rural regions.',
        bodyFa:
          'خط درآمد روزانه در مقابل هزینه‌ها را در نوار بالا نگاه کنید. اجرای کسری تنها برای مدت کوتاهی پایدار است — آمادگی شما با رسیدن خزانه به صفر کاهش می‌یابد.\n\nتصرف شهرهای دشمن با کارخانه‌های فعال معمولاً سریع‌تر از ساخت جدید است. مراکز صنعتی سالم را بر مناطق روستایی اولویت‌بندی کنید.',
      },
    ],
  },

  // ── Page 5: Strategy tips ─────────────────────────────────────────────────
  {
    titleEn: 'Strategy tips',
    titleFa: 'نکات استراتژیک',
    icon: pageIconStrategy(),
    sections: [
      {
        headEn: 'Supply lines',
        headFa: 'خطوط تأمین',
        bodyEn:
          'Units far from your cities or logistics depots receive reduced supply. Under-supplied units lose readiness quickly and cannot resupply ammunition. Always build a depot in the rear before a deep advance, and keep supply ships near your naval task forces.',
        bodyFa:
          'یونیت‌های دور از شهرها یا انبارهای لجستیک، تأمین کمتری دریافت می‌کنند. یونیت‌های ضعیف در تأمین، آمادگی را سریع از دست می‌دهند و نمی‌توانند مهمات تأمین کنند. همیشه قبل از یک پیشروی عمیق، یک انبار در عقب بسازید و کشتی‌های تأمین را نزدیک نیروی دریایی خود نگه دارید.',
      },
      {
        headEn: 'Technology priorities',
        headFa: 'اولویت‌های فناوری',
        bodyEn:
          'The research tree branches into logistics, armour, air and navy. Early priorities:\n\n• Logistics doctrine — extends supply reach, often more impactful than a new unit.\n• Composite armour — your tanks survive longer, reducing replacement costs.\n• Precision munitions — unlocks multirole aircraft, the most versatile unit in the game.\n• Integrated air defence — mandatory before fighting a peer air force.',
        bodyFa:
          'درخت پژوهش به لجستیک، زره، هوا و دریا شاخه می‌شود. اولویت‌های اولیه:\n\n• آموزه لجستیکی — دسترسی تأمین را گسترش می‌دهد، اغلب تأثیرگذارتر از یک یونیت جدید.\n• زره مرکب — تانک‌های شما بیشتر دوام می‌آورند و هزینه‌های جایگزینی را کاهش می‌دهد.\n• مهمات دقیق — هواپیمای چندنقشه را باز می‌کند، همه‌کاره‌ترین یونیت در بازی.\n• پدافند هوایی یکپارچه — قبل از جنگیدن با نیروی هوایی هم‌رده اجباری است.',
      },
      {
        headEn: 'Diplomacy',
        headFa: 'دیپلماسی',
        bodyEn:
          'Declaring war on too many nations at once lowers your stability and raises war weariness. Keep at least one stable trade partner for income. Alliances share the fog of war — your partner\'s sightings appear on your map. Non-aggression pacts buy time to reposition your forces.',
        bodyFa:
          'اعلام جنگ به تعداد زیادی کشور به طور همزمان، ثبات شما را کاهش می‌دهد و خستگی از جنگ را افزایش می‌دهد. حداقل یک شریک تجاری پایدار برای درآمد نگه دارید. اتحادها مه جنگ را به اشتراک می‌گذارند — مشاهدات شریکتان روی نقشه شما ظاهر می‌شود. پیمان عدم تجاوز وقت می‌خرد تا نیروهای خود را جابه‌جا کنید.',
      },
      {
        headEn: 'Force composition',
        headFa: 'ترکیب نیرو',
        bodyEn:
          'Avoid one-unit armies. A balanced combined-arms group contains:\n\n• Tanks or IFVs for the spearhead\n• Artillery for range\n• SAM batteries for air cover\n• A supply unit to extend operational reach\n\nAir superiority fighters should always be active before committing ground forces.',
        bodyFa:
          'از ارتش تک‌یونیتی پرهیز کنید. یک گروه متعادل با بازوهای ترکیبی شامل:\n\n• تانک یا خودرو رزمی برای پیشانه\n• توپخانه برای برد\n• باتری‌های موشک ضدهوایی برای پوشش هوایی\n• یک یونیت تأمین برای گسترش دامنه عملیاتی\n\nجنگنده‌های برتری هوایی باید همیشه قبل از تعهد نیروهای زمینی فعال باشند.',
      },
    ],
  },
];

/**
 * Help screen — five pages of real gameplay content.
 * Built to the reference layout: framed console, header with page counter,
 * prev/next arrows, scrolling body, dot-pager at the bottom.
 */
export class HelpScreen {
  readonly root: HTMLElement;

  private onBack: () => void;
  private page = 0;
  private header: HTMLElement;
  private body: HTMLElement;
  private pager: HTMLElement;
  private open = false;

  constructor(host: HTMLElement, onBack: () => void) {
    this.onBack = onBack;

    this.header = el('header', { class: 'help-head' });
    this.body = el('div', { class: 'help-body' });
    this.pager = el('div', { class: 'help-pager' });

    this.root = el('div', { class: 'help-screen' }, [
      el('div', { class: 'cfg-scrim' }),
      el('div', { class: 'frame-corner tl' }),
      el('div', { class: 'frame-corner tr' }),
      el('div', { class: 'frame-corner bl' }),
      el('div', { class: 'frame-corner br' }),
      el('div', { class: 'help-console' }, [
        this.header,
        this.body,
        el('footer', { class: 'help-foot' }, [
          el('button', {
            class: 'help-nav prev',
            attrs: { type: 'button', 'aria-label': 'Previous page' },
            html: prevArrow(),
            on: { click: () => this.changePage(-1) },
          }),
          this.pager,
          el('button', {
            class: 'help-nav next',
            attrs: { type: 'button', 'aria-label': 'Next page' },
            html: nextArrow(),
            on: { click: () => this.changePage(1) },
          }),
          el('button', {
            class: 'cfg-btn ghost',
            attrs: { type: 'button' },
            text: t('ui.back'),
            on: { click: () => this.onBack() },
          }),
        ]),
      ]),
    ]);

    this.root.hidden = true;
    host.appendChild(this.root);
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
    this.root.hidden = false;
    this.root.classList.add('open');
    this.render();
  }

  hide(): void {
    this.open = false;
    this.root.classList.remove('open');
    this.root.hidden = true;
  }

  refreshLocale(): void {
    if (this.open) this.render();
  }

  private changePage(delta: number): void {
    const next = this.page + delta;
    if (next < 0 || next >= PAGES.length) return;
    this.page = next;
    this.render();
  }

  private render(): void {
    this.root.setAttribute('dir', i18n.dir);
    this.renderHeader();
    this.renderBody();
    this.renderPager();
  }

  private renderHeader(): void {
    const page = PAGES[this.page]!;
    const l = loc();
    clear(this.header);
    this.header.append(
      el('button', {
        class: 'cfg-back',
        attrs: { type: 'button', 'aria-label': t('ui.back') },
        html: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
        on: { click: () => this.onBack() },
      }),
      el('div', { class: 'help-head-icon', html: page.icon }),
      el('div', { class: 'help-head-text' }, [
        el('p', { class: 'help-counter', text: `${this.page + 1} / ${PAGES.length}` }),
        el('h1', { class: 'help-title', text: tx(page.titleEn, page.titleFa, l) }),
      ]),
    );
  }

  private renderBody(): void {
    const page = PAGES[this.page]!;
    const l = loc();
    clear(this.body);
    this.body.scrollTop = 0;

    for (const section of page.sections) {
      const sectionEl = el('section', { class: 'help-section' });
      sectionEl.appendChild(
        el('h2', { class: 'help-section-title' }, [
          el('span', { class: 'help-section-rule' }),
          el('span', { text: tx(section.headEn, section.headFa, l) }),
        ]),
      );
      const bodyText = tx(section.bodyEn, section.bodyFa, l);
      if (bodyText) {
        // Respect \n line breaks for numbered lists.
        for (const line of bodyText.split('\n')) {
          if (!line.trim()) {
            sectionEl.appendChild(el('div', { class: 'help-spacer' }));
          } else if (/^[•\-]/.test(line.trim())) {
            sectionEl.appendChild(el('p', { class: 'help-bullet', text: line.trim() }));
          } else {
            sectionEl.appendChild(el('p', { class: 'help-para', text: line }));
          }
        }
      }
      if (section.items) {
        const grid = el('div', { class: 'help-items' });
        for (const item of section.items) {
          grid.appendChild(
            el('div', { class: 'help-item' }, [
              el('div', { class: 'help-item-icon', html: item.iconHtml }),
              el('div', { class: 'help-item-text' }, [
                el('strong', { class: 'help-item-name', text: tx(item.nameEn, item.nameFa, l) }),
                el('p', { class: 'help-item-desc', text: tx(item.descEn, item.descFa, l) }),
              ]),
            ]),
          );
        }
        sectionEl.appendChild(grid);
      }
      this.body.appendChild(sectionEl);
    }
  }

  private renderPager(): void {
    clear(this.pager);
    for (let i = 0; i < PAGES.length; i++) {
      this.pager.appendChild(
        el('button', {
          class: `help-dot ${i === this.page ? 'active' : ''}`,
          attrs: { type: 'button', 'aria-label': `Page ${i + 1}` },
          on: { click: () => { this.page = i; this.render(); } },
        }),
      );
    }
  }
}

// ── Page icons ──────────────────────────────────────────────────────────────

function pageIconIntro(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" fill="none" stroke="#f2d07a" stroke-opacity=".45"/><circle cx="24" cy="12" r="3" fill="#f2d07a" fill-opacity=".8"/><rect x="20" y="18" width="8" height="16" rx="2" fill="#f2d07a" fill-opacity=".8"/></svg>`;
}
function pageIconControls(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="8" y="14" width="32" height="22" rx="5" fill="none" stroke="#f2d07a" stroke-opacity=".5"/><circle cx="20" cy="23" r="4" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><circle cx="20" cy="23" r="1.5" fill="#f2d07a"/><circle cx="30" cy="20" r="2" fill="#f2d07a" fill-opacity=".7"/><circle cx="34" cy="24" r="2" fill="#f2d07a" fill-opacity=".7"/><circle cx="30" cy="28" r="2" fill="#f2d07a" fill-opacity=".7"/><circle cx="26" cy="24" r="2" fill="#f2d07a" fill-opacity=".7"/></svg>`;
}
function pageIconUnits(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="6" y="26" width="22" height="10" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><rect x="10" y="20" width="10" height="8" rx="1" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M28 28h8" stroke="#f2d07a" stroke-opacity=".6" stroke-width="1.5"/><path d="M32 24l8 4-8 4z" fill="#f2d07a" fill-opacity=".7"/><circle cx="10" cy="38" r="3" fill="#f2d07a" fill-opacity=".6"/><circle cx="20" cy="38" r="3" fill="#f2d07a" fill-opacity=".6"/></svg>`;
}
function pageIconResources(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="12" fill="none" stroke="#f2d07a" stroke-opacity=".5"/><ellipse cx="24" cy="24" rx="12" ry="5" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M24 12v24" stroke="#f2d07a" stroke-opacity=".5"/></svg>`;
}
function pageIconStrategy(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 36l10-16 8 8 8-12 6 8" fill="none" stroke="#f2d07a" stroke-opacity=".8" stroke-width="1.6"/><circle cx="8" cy="36" r="2.5" fill="#f2d07a" fill-opacity=".7"/><circle cx="40" cy="24" r="2.5" fill="#f2d07a" fill-opacity=".7"/></svg>`;
}

// ── Gesture icons ────────────────────────────────────────────────────────────

function gestureTap(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 4a8 8 0 0 1 8 8" fill="none" stroke="#7fd6ff" stroke-opacity=".7"/><circle cx="18" cy="20" r="10" fill="none" stroke="#f2d07a" stroke-opacity=".6"/><circle cx="18" cy="20" r="3" fill="#f2d07a" fill-opacity=".8"/></svg>`;
}
function gestureLong(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="20" r="10" fill="none" stroke="#f2d07a" stroke-opacity=".6"/><circle cx="18" cy="20" r="3" fill="#f2d07a" fill-opacity=".8"/><circle cx="18" cy="20" r="7" fill="none" stroke="#f2d07a" stroke-opacity=".3" stroke-dasharray="2 2"/></svg>`;
}
function gestureDrag(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M8 18h20M24 12l6 6-6 6" fill="none" stroke="#f2d07a" stroke-opacity=".8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function gesturePinch(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="6" fill="none" stroke="#f2d07a" stroke-opacity=".6"/><path d="M6 6l6 6M30 6l-6 6M6 30l6-6M30 30l-6-6" stroke="#f2d07a" stroke-opacity=".8" stroke-width="1.5" stroke-linecap="round"/></svg>`;
}
function gestureMinimap(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="6" width="28" height="20" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".5"/><rect x="20" y="12" width="8" height="6" rx="1" fill="#f2d07a" fill-opacity=".35"/><circle cx="12" cy="30" r="3" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M12 20v7" stroke="#f2d07a" stroke-opacity=".8" stroke-linecap="round"/></svg>`;
}

function kbdKey(label: string): string {
  return `<span class="help-kbd">${label}</span>`;
}

// ── Unit icons ───────────────────────────────────────────────────────────────

function unitIconMBT(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="18" width="22" height="10" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><rect x="8" y="12" width="10" height="8" rx="1" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M18 16h8" stroke="#f2d07a" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="30" r="3" fill="#f2d07a" fill-opacity=".5"/><circle cx="18" cy="30" r="3" fill="#f2d07a" fill-opacity=".5"/></svg>`;
}
function unitIconIFV(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="20" width="20" height="8" rx="2" fill="none" stroke="#7fd6ff" stroke-opacity=".8"/><rect x="8" y="14" width="8" height="8" rx="1" fill="none" stroke="#7fd6ff" stroke-opacity=".8"/><circle cx="8" cy="30" r="2.5" fill="#7fd6ff" fill-opacity=".5"/><circle cx="18" cy="30" r="2.5" fill="#7fd6ff" fill-opacity=".5"/></svg>`;
}
function unitIconArt(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="22" width="18" height="8" rx="1" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M14 22V14M14 14l12-5" stroke="#f2d07a" stroke-width="1.5" stroke-linecap="round"/><circle cx="6" cy="32" r="2.5" fill="#f2d07a" fill-opacity=".5"/><circle cx="16" cy="32" r="2.5" fill="#f2d07a" fill-opacity=".5"/></svg>`;
}
function unitIconSAM(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="4" y="24" width="16" height="6" rx="1" fill="none" stroke="#7fd6ff" stroke-opacity=".8"/><path d="M10 24V14l5-5M10 24V14l-5-5" stroke="#7fd6ff" stroke-width="1.4" stroke-linecap="round"/></svg>`;
}
function unitIconFighter(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 8l3 14h-6zM8 20l10 2v-4L8 20zM28 20l-10 2v-4l10 2zM15 24l3 4 3-4" fill="none" stroke="#f2d07a" stroke-opacity=".8" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
}
function unitIconBomber(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 10l4 14h-8zM4 20l14 4v-6L4 20zM32 20l-14 4v-6l14 2zM15 26l3 4 3-4" fill="none" stroke="#7fd6ff" stroke-opacity=".8" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
}
function unitIconAWACS(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 14l2 10h-4z" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><ellipse cx="18" cy="12" rx="10" ry="3.5" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M6 20l12 3 12-3" fill="none" stroke="#f2d07a" stroke-opacity=".5"/></svg>`;
}
function unitIconDestroyer(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M4 22h28l-4 6H8z" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M10 22V14h8v8M20 22v-6h4v6" fill="none" stroke="#f2d07a" stroke-opacity=".6"/></svg>`;
}
function unitIconCarrier(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M2 24h32l-3 6H5z" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><rect x="6" y="18" width="22" height="6" fill="none" stroke="#f2d07a" stroke-opacity=".5"/><path d="M18 18v-6l5 6" fill="none" stroke="#f2d07a" stroke-opacity=".8" stroke-linejoin="round"/></svg>`;
}

// ── Resource icons ───────────────────────────────────────────────────────────

function resIconMoney(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="12" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><text x="18" y="23" text-anchor="middle" fill="#f2d07a" font-size="13" font-family="serif">$</text></svg>`;
}
function resIconFuel(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="10" y="10" width="12" height="18" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M14 28v-6h8v2a3 3 0 0 0 3 3h1" fill="none" stroke="#f2d07a" stroke-opacity=".6"/><path d="M14 14h8" stroke="#f2d07a" stroke-opacity=".5"/></svg>`;
}
function resIconAmmo(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><rect x="13" y="8" width="4" height="20" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><rect x="19" y="10" width="4" height="18" rx="2" fill="none" stroke="#f2d07a" stroke-opacity=".6"/></svg>`;
}
function resIconIndustry(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M8 28V16l8-8 8 8v12z" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M14 28v-8h8v8" fill="none" stroke="#f2d07a" stroke-opacity=".6"/><path d="M8 20h20" stroke="#f2d07a" stroke-opacity=".4"/></svg>`;
}
function resIconManpower(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="12" r="5" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M10 28c0-5 3.6-8 8-8s8 3 8 8" fill="none" stroke="#f2d07a" stroke-opacity=".8"/></svg>`;
}
function resIconPop(): string {
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="12" cy="14" r="4" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><circle cx="24" cy="14" r="4" fill="none" stroke="#f2d07a" stroke-opacity=".8"/><path d="M4 28c0-4 3-7 8-7M32 28c0-4-3-7-8-7M12 28c0-4 2.6-6 6-6s6 2 6 6" fill="none" stroke="#f2d07a" stroke-opacity=".6"/></svg>`;
}

// ── Navigation arrows ────────────────────────────────────────────────────────

function prevArrow(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function nextArrow(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
