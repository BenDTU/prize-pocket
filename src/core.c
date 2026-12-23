// Home bank: display timing, palettes, maps, sprites, input and the main loop.
#include "core.h"

Save progress;
uint8_t T8, scene, next_scene, sel_machine, won_id, won_gold, won_by_bounce, first_visit,
    hub_just_entered;
uint16_t scene_frames;
uint8_t held, pressed, repeated, repeat_timer;
uint32_t shown_coins;
uint8_t next_scroll_x, next_window_y, next_band1, next_band2, band1_line, band2_line;
uint8_t bg_colours[64], bg_colours_full[64];
static uint8_t obj_colours[64];
char text_buf[40], ticker[72];
uint8_t market_ticked, market_has_news;
static uint16_t market_timer;
const uint8_t set_cost[3] = {10, 25, 60}, set_need[3] = {0, 7, 16};
const char *const set_name[3] = {"SNACK SHACK", "CRITTER COVE", "COSMIC CLAW"};

#define EVENTS_MAX 424
static uint8_t events[EVENTS_MAX],
    events_full[EVENTS_MAX]; // palette events: live copy and full-brightness original
uint8_t *event_ptr;
static uint8_t *band1_ptr, *band2_ptr;
static volatile uint8_t ready, frames;
static uint8_t scroll_x, scroll_y, window_y, obj_colours_dirty;
static uint8_t dirty_first[2], dirty_last[2], upload_blocks, upload_vram_bank;
static uint16_t upload_dest;
static uint8_t *oam, oam_count, oam_last_count[2], oam_buffer;

// Fires at the start of a line, waits for hblank, then writes scroll and up to eight colours for
// the next line.
void lcd_isr(void) NAKED {
    // clang-format off
__asm
  push af
  push hl
  push bc
  push de
  ld hl, #_event_ptr
  ld a, (hl+)
  ld h, (hl)
  ld l, a
  ld a, (hl+)
  push hl
  ld e, a
  ld d, #0
  ld hl, #9$
  add hl, de
  ld d, h
  ld e, l
  pop hl
  ld a, (hl+)
  ld b, a
  ld a, (hl+)
  push de
  ld e, a
  ld c, #0x69
1$:
  ldh a, (#0x41)
  and #3
  jr nz, 1$
  ld a, b
  ldh (#0x43), a
  ld a, e
  ldh (#0x42), a
  ret
9$:
  .rept 8
  ld a, (hl+)
  ldh (#0x68), a
  ld a, (hl+)
  ldh (c), a
  ld a, (hl+)
  ldh (c), a
  .endm
  ld a, (hl+)
  ldh (#0x45), a
  ld a, l
  ld (#_event_ptr), a
  ld a, h
  ld (#_event_ptr + 1), a
  pop de
  pop bc
  pop hl
  pop af
  reti
__endasm;
    // clang-format on
}
ISR_VECTOR(VECTOR_STAT, lcd_isr)

static void palcopy(const uint8_t *s,
                    uint8_t port) NAKED { // 64 bytes to BCPD (0x69) or OCPD (0x6B)
    s;
    port;
    // clang-format off
__asm
  ld c, a
  dec c
  ld a, #0x80
  ldh (c), a
  inc c
  ld h, d
  ld l, e
  ld b, #8
2$:
  .rept 8
  ld a, (hl+)
  ldh (c), a
  .endm
  dec b
  jr nz, 2$
  ret
__endasm;
    // clang-format on
}

static void gdma(uint16_t src, uint16_t dst, uint8_t blocks) {
    rHDMA1 = src >> 8;
    rHDMA2 = (uint8_t)src;
    rHDMA3 = dst >> 8;
    rHDMA4 = (uint8_t)dst;
    rHDMA5 = blocks - 1;
}

static void vblank_isr(void) NONBANKED {
    uint8_t left = 40, r, y; // map budget in rows x 2 banks
    if (ready) {
        scroll_x = next_scroll_x;
        window_y = next_window_y;
        if (band1_ptr)
            *band1_ptr = next_band1;
        if (band2_ptr)
            *band2_ptr = next_band2;
    }
    event_ptr = events + 1;
    rLYC = events[0];
    SCX_REG = scroll_x;
    SCY_REG = scroll_y;
    WY_REG = window_y;
    palcopy(bg_colours, 0x69);
    frames++;
    if (!ready)
        return;
    if (obj_colours_dirty) {
        palcopy(obj_colours, 0x6B);
        obj_colours_dirty = 0;
    }
    if (upload_blocks) {
        rVBK = upload_vram_bank;
        gdma(0xD800, upload_dest, upload_blocks);
        upload_blocks = 0;
    } else {
        y = dirty_first[0];
        if (y <= dirty_last[0]) {
            r = dirty_last[0] - y + 1;
            rVBK = 0;
            gdma(0xD000 + (uint16_t)y * 32, 0x9800 + (uint16_t)y * 32, r << 1);
            rVBK = 1;
            gdma(0xD240 + (uint16_t)y * 32, 0x9800 + (uint16_t)y * 32, r << 1);
            left -= r << 1;
            dirty_first[0] = 255;
            dirty_last[0] = 0;
        }
        y = dirty_first[1];
        if (y <= dirty_last[1]) {
            r = dirty_last[1] - y + 1;
            if ((uint8_t)(r << 1) <= left) {
                rVBK = 0;
                gdma(0xD480 + (uint16_t)y * 32, 0x9C00 + (uint16_t)y * 32, r << 1);
                rVBK = 1;
                gdma(0xD620 + (uint16_t)y * 32, 0x9C00 + (uint16_t)y * 32, r << 1);
                dirty_first[1] = 255;
                dirty_last[1] = 0;
            }
        }
    }
    rVBK = 0;
    ready = 0;
}

// --- maps ---
void dirty(uint8_t L, uint8_t y0, uint8_t y1) NONBANKED {
    if (y0 < dirty_first[L])
        dirty_first[L] = y0;
    if (y1 > dirty_last[L])
        dirty_last[L] = y1;
}

void put_tile(uint8_t L, uint8_t x, uint8_t y, uint8_t slot, uint8_t at) NONBANKED {
    uint16_t i = (uint16_t)y * 32 + x;
    if (L) {
        WIN_MAP[i] = slot ^ 0x80;
        WIN_ATTR[i] = at;
    } else {
        BG_MAP[i] = slot ^ 0x80;
        BG_ATTR[i] = at;
    }
    dirty(L, y, y);
}

void print_text(uint8_t L, uint8_t x, uint8_t y, const char *s, uint8_t sty) NONBANKED {
    uint16_t i = (uint16_t)y * 32 + x;
    uint8_t *m = (L ? WIN_MAP : BG_MAP) + i, *a = (L ? WIN_ATTR : BG_ATTR) + i,
            b = (sty == BOLD ? 182
                 : sty       ? 91
                             : 0) -
                32,
            c;
    while ((c = *s++)) {
        *m++ = (uint8_t)(c + b) ^ 0x80;
        *a++ = TEXT_ATTR;
    }
    dirty(L, y, y);
}

void print_centred(uint8_t L, uint8_t y, const char *s, uint8_t sty) NONBANKED {
    print_text(L, (20 - (uint8_t)strlen(s)) >> 1, y, s, sty);
}

void clear_rect(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED {
    uint16_t i = (uint16_t)y * 32 + x;
    dirty(L, y, y + h - 1);
    while (h--) {
        memset((L ? WIN_MAP : BG_MAP) + i, 0x80, w);
        memset((L ? WIN_ATTR : BG_ATTR) + i, TEXT_ATTR, w);
        i += 32;
    }
}

void box(uint8_t L, uint8_t x, uint8_t y, uint8_t w, uint8_t h) NONBANKED {
    uint8_t i, x1 = x + w - 1, y1 = y + h - 1;
    clear_rect(L, x, y, w, h);
    for (i = x + 1; i < x1; i++) {
        put_tile(L, i, y, 242, TEXT_ATTR);
        put_tile(L, i, y1, 247, TEXT_ATTR);
    }
    for (i = y + 1; i < y1; i++) {
        put_tile(L, x, i, 244, TEXT_ATTR);
        put_tile(L, x1, i, 245, TEXT_ATTR);
    }
    put_tile(L, x, y, 241, TEXT_ATTR);
    put_tile(L, x1, y, 243, TEXT_ATTR);
    put_tile(L, x, y1, 246, TEXT_ATTR);
    put_tile(L, x1, y1, 248, TEXT_ATTR);
}

void bcopy(uint8_t bank, void *d, const void *s, uint16_t n) NONBANKED {
    uint8_t b = CURRENT_BANK;
    SWITCH_ROM(bank);
    memcpy(d, s, n);
    SWITCH_ROM(b);
}

void maprect(uint8_t bank, const uint8_t *m, const uint8_t *a, uint8_t x, uint8_t y, uint8_t w,
             uint8_t h) NONBANKED {
    uint8_t b = CURRENT_BANK;
    uint16_t i = (uint16_t)y * 32 + x;
    SWITCH_ROM(bank);
    dirty(BG, y, y + h - 1);
    while (h--) {
        memcpy(BG_MAP + i, m, w);
        m += w;
        if (a) {
            memcpy(BG_ATTR + i, a, w);
            a += w;
        }
        i += 32;
    }
    SWITCH_ROM(b);
}

void commit(void) NONBANKED {
    ready = 1;
    do
        vsync();
    while (ready);
    snd_sync();
}

void vstage(uint16_t dst, uint8_t vb, uint8_t n) NONBANKED {
    upload_dest = dst;
    upload_vram_bank = vb;
    upload_blocks = n;
    commit();
}

void vtiles(uint8_t bank, const uint8_t *src, uint16_t dst, uint8_t vb, uint16_t n) NONBANKED {
    while (n) {
        uint8_t k = n > 80 ? 80 : (uint8_t)n;
        bcopy(bank, TILE_STAGING, src, (uint16_t)k * 16);
        vstage(dst, vb, k);
        src += (uint16_t)k * 16;
        dst += (uint16_t)k * 16;
        n -= k;
    }
}

// --- palettes and fades ---
static void half(uint8_t *d, const uint8_t *s, uint8_t k) { // one colour, halved k times
    uint16_t c = s[0] | (uint16_t)s[1] << 8;
    while (k--)
        c = (c >> 1) & 0x3DEF;
    d[0] = (uint8_t)c;
    d[1] = c >> 8;
}

static void fade(uint8_t k) { // 0 full .. 5 black
    uint8_t i;
    const uint8_t *s = events_full;
    uint8_t *d = events;
    for (i = 0; i < 64; i += 2) {
        half(bg_colours + i, bg_colours_full + i, k);
        half(obj_colours + i, obj_pal + i, k);
    }
    obj_colours_dirty = 1;
    if (*s != 255) {
        ++s;
        ++d;
        for (;;) {
            uint8_t j = *s;
            s += 3;
            d += 3;
            while (j < 56) {
                ++s;
                ++d;
                half(d, s, k);
                s += 2;
                d += 2;
                j += 7;
            }
            ++d;
            if (*s++ == 255)
                break;
        }
    }
}

void setcol(uint8_t i, uint16_t c) NONBANKED {
    i <<= 1;
    bg_colours[i] = bg_colours_full[i] = (uint8_t)c;
    bg_colours[i + 1] = bg_colours_full[i + 1] = c >> 8;
}

uint8_t *evfind(uint8_t line) NONBANKED { // scx slot of the event that takes effect on a line
    uint8_t *p = events, l;
    while ((l = *p++) != 255) {
        uint8_t n = 8 - *p / 7;
        if (l == line - 1)
            return p + 1;
        p += 3 + n * 3;
    }
    return 0;
}

void screen(uint8_t bank, const uint8_t *tiles, uint8_t n, const uint8_t *m, const uint8_t *a,
            uint8_t w, uint8_t h, const uint8_t *pal, const uint8_t *ev, uint16_t evn) NONBANKED {
    vtiles(bank, tiles, BG_TILE_ADDR(0), 0, n);
    clear_rect(BG, 0, 0, 32, 18);
    maprect(bank, m, a, 0, 0, w, h);
    bcopy(bank, bg_colours_full, pal, 64);
    bcopy(bank, events_full, ev, evn);
}

// --- sprites ---
void draw_sprites(uint8_t t, uint8_t n, int16_t x, int16_t y, uint8_t at) NONBANKED {
    uint8_t yy;
    int8_t s = 2;
    if (y <= -16 || y >= 144)
        return;
    yy = (uint8_t)(y + 16);
    if (at & 0x20) {
        t += (n - 1) << 1;
        s = -2;
    }
    while (n--) {
        if (x > -8 && x < 160 && oam_count < 40) {
            oam[0] = yy;
            oam[1] = (uint8_t)(x + 8);
            oam[2] = t;
            oam[3] = at;
            oam += 4;
            oam_count++;
        }
        x += 8;
        t += s;
    }
}

void draw_prize(uint8_t id, uint8_t g, int16_t x, int16_t y) NONBANKED {
    draw_sprites(id << 2, 2, x, y, 8 | (g ? 6 : prize_pal[id]));
}

int8_t sine(uint8_t a) NONBANKED {
    return sin_tab[a & 63];
}

static void oam_begin(void) {
    oam_buffer ^= 1;
    oam = oam_buffer ? OAM_SECOND : (uint8_t *)shadow_OAM;
    oam_count = 0;
}

static void oam_end(void) {
    uint8_t i = oam_count, e = oam_last_count[oam_buffer];
    oam_last_count[oam_buffer] = i;
    while (i < e) {
        *oam = 0;
        oam += 4;
        i++;
    }
    _shadow_OAM_base = oam_buffer ? 0xDD : (uint8_t)((uint16_t)&shadow_OAM >> 8);
}

// --- text ---
char *append(char *d, const char *s) NONBANKED {
    while ((*d = *s++))
        d++;
    return d;
}

char *append_number(char *d, uint32_t v) NONBANKED {
    char t[8];
    uint8_t i = 0;
    if (v < 65536ul) {
        uint16_t w = (uint16_t)v;
        do {
            t[i++] = '0' + w % 10;
            w /= 10;
        } while (w);
    } else
        do {
            t[i++] = '0' + (uint8_t)(v % 10);
            v /= 10;
        } while (v);
    while (i)
        *d++ = t[--i];
    *d = 0;
    return d;
}

void money(uint8_t L, uint8_t y) NONBANKED {
    char b[10];
    uint8_t n;
    b[0] = '$';
    append_number(b + 1, shown_coins);
    n = (uint8_t)strlen(b);
    clear_rect(L, 13, y, 6, 1);
    print_text(L, 19 - n, y, b, PLAIN);
}

// --- shared game rules ---
uint8_t random_below(uint8_t n) NONBANKED {
    return (uint8_t)(((uint16_t)rand() * n) >> 8);
}

int16_t gauss(void) NONBANKED {
    int16_t s = (int16_t)rand() + rand() + rand() - 382;
    return (s * 13) >> 3;
}

uint16_t price(uint8_t id, uint8_t g) NONBANKED {
    uint32_t v = (uint32_t)prize_price[id] *
                 exp_tab[(uint8_t)((uint16_t)(progress.market_level[id] + 282) >> 2)];
    if (g)
        v *= 6;
    v = (v + 128) >> 8;
    return v ? (uint16_t)v : 1;
}

uint8_t owned_count(uint8_t id) NONBANKED {
    return progress.own[id] + progress.gold[id];
}

uint8_t total_found(void) NONBANKED {
    uint8_t i, n = 0;
    for (i = 0; i < 30; i++)
        if (owned_count(i))
            n++;
    return n;
}

uint8_t set_found(uint8_t s) NONBANKED {
    uint8_t i, n = 0;
    s *= 10;
    for (i = 0; i < 10; i++)
        if (owned_count(s + i))
            n++;
    return n;
}

uint8_t spare_count(void) NONBANKED {
    uint8_t i;
    uint16_t n = 0;
    for (i = 0; i < 30; i++) {
        if (progress.own[i] > 1)
            n += progress.own[i] - 1;
        if (progress.gold[i] > 1)
            n += progress.gold[i] - 1;
    }
    return n > 99 ? 99 : (uint8_t)n;
}

uint8_t is_set_open(uint8_t s) NONBANKED {
    return total_found() >= set_need[s];
}

void addcoins(uint32_t n) NONBANKED {
    progress.coins += n;
    if (progress.coins > 99999ul)
        progress.coins = 99999ul;
}

// --- main loop ---
static void draw(void) {
    oam_begin();
    switch (scene) {
    case S_TITLE:
        title_draw();
        break;
    case S_HOW:
        how_draw();
        break;
    case S_HUB:
        hub_draw();
        break;
    case S_CRANE:
        crane_draw();
        break;
    case S_GET:
        get_draw();
        break;
    case S_SHELF:
        shelf_draw();
        break;
    case S_MARKET:
        market_draw();
        break;
    case S_END:
        end_draw();
        break;
    }
    oam_end();
}

static void update(void) {
    switch (scene) {
    case S_TITLE:
        title_update();
        break;
    case S_HOW:
        how_update();
        break;
    case S_HUB:
        hub_update();
        break;
    case S_CRANE:
        crane_update();
        break;
    case S_GET:
        get_update();
        break;
    case S_SHELF:
        shelf_update();
        break;
    case S_MARKET:
        market_update();
        break;
    case S_END:
        end_update();
        break;
    }
}

static void enter(uint8_t n) {
    uint8_t i;
    for (i = 0; i < 5; i++) {
        fade(i + 1);
        draw();
        commit();
        commit();
    } // fade out
    memset(bg_colours, 0, 64);
    events[0] = 255;
    band1_ptr = band2_ptr = 0;
    oam_begin();
    oam_end();
    next_scroll_x = 0;
    next_window_y = 144;
    next_band1 = next_band2 = 0;
    band1_line = band2_line = 0;
    scroll_y = 0;
    commit();
    events_full[0] = 255;
    clear_rect(WN, 0, 0, 20, 13);
    scene_frames = 0;
    scene = n;
    switch (n) {
    case S_TITLE:
        title_enter();
        break;
    case S_HOW:
        how_enter();
        break;
    case S_HUB:
        hub_enter();
        break;
    case S_CRANE:
        crane_enter();
        break;
    case S_GET:
        get_enter();
        break;
    case S_SHELF:
        shelf_enter();
        break;
    case S_MARKET:
        market_enter();
        break;
    case S_END:
        end_enter();
        break;
    }
    memcpy(events, events_full, EVENTS_MAX);
    events[0] = 255;
    scroll_y = (n == S_SHELF || n == S_MARKET) ? 255 : 0;
    draw();
    commit();
    commit();
    {
        uint8_t l = events_full[0];
        fade(5);
        events[0] = l;
    } // the first line number arms the palette events
    if (band1_line)
        band1_ptr = evfind(band1_line);
    if (band2_line)
        band2_ptr = evfind(band2_line);
    for (i = 5; i--;) {
        fade(i);
        draw();
        commit();
        commit();
    }
}

void main(void) NONBANKED {
    uint8_t k, p = 0;
    if (_cpu == CGB_TYPE)
        cpu_fast();
    DISPLAY_OFF;
    ENABLE_RAM;
    SWITCH_RAM(0);
    DISABLE_RAM;
    memset(BG_MAP, 0x80, 0x240);
    memset(BG_ATTR, TEXT_ATTR, 0x240);
    memset(WIN_MAP, 0x80, 0x1A0);
    memset(WIN_ATTR, TEXT_ATTR, 0x1A0);
    memset(OAM_SECOND, 0, 160);
    memset((void *)shadow_OAM, 0, 160);
    rVBK = 0;
    memset((void *)0x9800, 0x80, 0x800);
    rVBK = 1;
    memset((void *)0x9800, TEXT_ATTR, 0x800);
    rVBK = 0;
    events[0] = events_full[0] = 255;
    dirty_first[0] = 0;
    dirty_last[0] = 17;
    dirty_first[1] = 255;
    dirty_last[1] = 0;
    next_window_y = window_y = 144;
    oam_last_count[0] = oam_last_count[1] = 0;
    events[1] = 56;
    events[2] = events[3] = 0;
    events[4] = 255;
    event_ptr = events + 1;
    rLYC = 255;
    CRITICAL {
        add_VBL(vblank_isr);
        STAT_REG = 0x40;
        IF_REG = 0;
    }
    WX_REG = 7;
    set_interrupts(VBL_IFLAG | LCD_IFLAG);
    LCDC_REG = 0xE7;
    snd_init();
    vtiles(BANK(as_font), font_tiles, BG_TILE_ADDR(0), 1, 249);
    vtiles(BANK(as_obj), obj_misc, OBJ_TILE_ADDR(0), 0, SP_BIG);
    vtiles(BANK(as_obj), obj_prize, OBJ_TILE_ADDR(0), 1, 120);
    k = DIV_REG;
    initrand(k | 0x5A00);
    load();
    shown_coins = progress.coins;
    scene = S_TITLE;
    next_scene = 255;
    enter(S_TITLE);
    for (;;) {
        k = joypad();
        pressed = k & ~p;
        if (k != p || !(k & 0x0F)) {
            repeat_timer = 0;
            repeated = 0;
        } else if (++repeat_timer >= 18) {
            repeat_timer = 13;
            repeated = k & 0x0F;
        } else
            repeated = 0;
        p = held = k;
        if (pressed)
            rand();
        update();
        scene_frames++;
        if (++market_timer >= 480) {
            market_timer = 0;
            market_tick();
            market_ticked = 1;
        }
        if (shown_coins != progress.coins) {
            uint32_t d;
            if (shown_coins < progress.coins) {
                d = (progress.coins - shown_coins) >> 3;
                shown_coins += d ? d : 1;
            } else {
                d = (shown_coins - progress.coins) >> 3;
                shown_coins -= d ? d : 1;
            }
        }
        if (next_scene != 255) {
            k = next_scene;
            next_scene = 255;
            enter(k);
            p = held = joypad();
            pressed = 0;
            continue;
        }
        draw();
        commit();
    }
}
