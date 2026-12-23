#pragma bank 255
// The prize market: live chart, price list and selling.
#include "core.h"
#define CHART_TILE_BASE 8

// Each listing entry is a prize id, with bit 7 set for the gold variant
static uint8_t listing[60], listing_count, selected, scroll_top, sell_qty, chart_delay, coin_frames,
    ticker_x, ticker_half;
static const char *ticker_pos;
static uint8_t ticker_gap;
#define ENTRY_ID(e) ((e) & 31)
#define ENTRY_GOLD(e) ((e) >> 7)

static uint8_t copies_of(uint8_t e) {
    return ENTRY_GOLD(e) ? progress.gold[ENTRY_ID(e)] : progress.own[ENTRY_ID(e)];
}

// Everything owned, with those that have spares first
static void build_listing(void) {
    uint8_t p, i;
    listing_count = 0;
    for (p = 0; p < 2; p++)
        for (i = 0; i < 30; i++) {
            if (progress.gold[i] && (progress.gold[i] > 1) != p)
                listing[listing_count++] = i | 128;
            if (progress.own[i] && (progress.own[i] > 1) != p)
                listing[listing_count++] = i;
        }
    if (selected >= listing_count)
        selected = listing_count ? listing_count - 1 : 0;
}

// Sell n copies one at a time, each sale lowering the price a little. It only changes the market,
// so draw_hint() calls it for a quote and then restores the level.
static uint32_t sale_value(uint8_t e, uint8_t n) {
    uint32_t s = 0;
    uint8_t id = ENTRY_ID(e);
    while (n--) {
        s += price(id, ENTRY_GOLD(e));
        progress.market_level[id] -= 18;
        if (progress.market_level[id] < -282)
            progress.market_level[id] = -282;
    }
    return s;
}

// Price sample from `back` ticks ago (hist is a ring buffer)
static uint8_t history_at(uint8_t id, uint8_t back) {
    uint8_t p = progress.history_head;
    if (back >= progress.history_len)
        back = progress.history_len - 1;
    p = p >= back ? p - back : p + HIST - back;
    return progress.hist[id][p];
}

// Compare now with four ticks ago
static char trend_arrow(uint8_t id) {
    uint8_t a = history_at(id, 4), b = (uint8_t)((uint16_t)(progress.market_level[id] + 282) >> 2);
    return b > a + 2 ? '^' : b + 2 < a ? '_' : '=';
}

// Seven visible rows: name, spare count, price and trend
static void draw_list(void) {
    uint8_t r, n, e, y, sty;
    char *p, c[2];
    if (selected < scroll_top)
        scroll_top = selected;
    if (selected > scroll_top + 6)
        scroll_top = selected - 6;
    clear_rect(BG, 0, 8, 20, 7);
    c[1] = 0;
    if (!listing_count) {
        print_centred(BG, 10, "NOTHING HERE YET", PLAIN);
        print_centred(BG, 12, "Win a prize first!", DIM);
        return;
    }
    for (r = 0; r < 7 && r + scroll_top < listing_count; r++) {
        e = listing[r + scroll_top];
        n = copies_of(e);
        y = 8 + r;
        sty = r + scroll_top == selected || n > 1 ? PLAIN : DIM;
        p = append(text_buf, r + scroll_top == selected ? ">" : " ");
        if (ENTRY_GOLD(e))
            p = append(p, "*");
        append(p, prize_name[ENTRY_ID(e)]);
        text_buf[12] = 0;
        print_text(BG, 0, y, text_buf, sty);
        if (n > 1) {
            p = append(text_buf, "x");
            append_number(p, n - 1);
            print_text(BG, 12, y, text_buf, sty);
        }
        append_number(text_buf, price(ENTRY_ID(e), ENTRY_GOLD(e)));
        n = (uint8_t)strlen(text_buf);
        print_text(BG, 19 - n, y, text_buf, sty);
        c[0] = trend_arrow(ENTRY_ID(e));
        print_text(BG, 19, y, c, c[0] == '^' ? PLAIN : DIM);
    }
}

// The chart and facts for the selected prize. The chart is drawn pixel by pixel into 60 tiles in
// work RAM, then sent in one VBlank. Each tile row is two bytes, one per bit of the colour.
static void draw_detail(void) {
    uint8_t e, id, i, n, y, v, lo = 52, hi = 87, mid, cy, py = 255, lx, a, z;
    int16_t pc;
    char *p;
    static uint8_t *q, *w;
    clear_rect(BG, 15, 2, 4, 5);
    memset(TILE_STAGING, 0, 1024);
    if (listing_count) {
        e = listing[selected];
        id = ENTRY_ID(e);
        n = progress.history_len;
        for (i = 0; i < n; i++) {
            v = history_at(id, i);
            if (v < lo)
                lo = v;
            if (v > hi)
                hi = v;
        }
        z = hi - lo;
        mid = 37 - (uint8_t)((uint16_t)(70 - lo) * 34 / z);
        for (i = 0; i < n; i++) {
            lx = (HIST - n + i) << 1;
            cy = 37 - (uint8_t)((uint16_t)(history_at(id, n - 1 - i) - lo) * 34 / z);
            if (py == 255)
                py = cy;
            a = 0xC0 >> (lx & 6);
            {
                uint8_t l = a & (a << 1), r1 = a & (a >> 1);
                uint8_t t0 = cy < py ? cy : py, t1 = cy < py ? py : cy;
                l = a ^ r1;
                q = TILE_STAGING + ((uint16_t)(lx >> 3) << 4);
                w = q + (uint16_t)(t0 >> 3) * 192 + ((t0 & 7) << 1);
                for (y = t0; y < 40; y++) {
                    if (y == cy) {
                        w[0] |= a;
                        w[1] |= a;
                    } else if (y <= t1) {
                        w[0] |= l;
                        w[1] |= l;
                        if (y > cy && (y & 1))
                            w[1] |= r1;
                    } else
                        w[1] |= y & 1 ? r1 : l;
                    w += 2;
                    if ((y & 7) == 7)
                        w += 176;
                }
            }
            py = cy;
        }
        for (i = 0; i < 12; i++) {
            w = TILE_STAGING + ((uint16_t)i << 4) + (uint16_t)(mid >> 3) * 192 + ((mid & 7) << 1);
            w[0] |= 0x88;
            w[1] |= 0x88;
        }
        bcopy(BANK(as_prize), TILE_STAGING + 960, prize_bg + (uint16_t)id * 64, 64);
        for (i = 0; i < 4; i++)
            put_tile(BG, 16 + (i & 1), 2 + (i >> 1), CHART_TILE_BASE + 60 + i,
                     ENTRY_GOLD(e) ? 6 : prize_pal[id]);
        p = append(text_buf, "$");
        append_number(p, price(id, ENTRY_GOLD(e)));
        print_text(BG, strlen(text_buf) > 4 ? 14 + 1 : 15, 4, text_buf, PLAIN);
        pc = (int16_t)(((uint32_t)
                            exp_tab[(uint8_t)((uint16_t)(progress.market_level[id] + 282) >> 2)] *
                        100) >>
                       8) -
             100;
        p = text_buf;
        if (pc < 0) {
            p = append(p, "-");
            a = (uint8_t)-pc;
        } else {
            if (pc)
                p = append(p, "+");
        }
        p = append_number(p, pc < 0 ? (uint16_t)-pc : (uint16_t)pc);
        append(p, "%");
        print_text(BG, 15, 5, text_buf, pc > 0 ? PLAIN : DIM);
        print_text(BG, 15, 6, pc > 25 ? "SELL" : pc < -15 ? "WAIT" : "FAIR", DIM);
    }
    vstage(BG_TILE_ADDR(CHART_TILE_BASE), 0, 64);
}

// The bottom two lines: the sale being set up, and what the buttons do
static void draw_hint(void) {
    uint8_t e = listing[selected];
    char *p;
    clear_rect(BG, 0, 15, 20, 2);
    if (sell_qty) {
        int16_t k = progress.market_level[ENTRY_ID(e)];
        uint32_t v = sale_value(e, sell_qty);
        progress.market_level[ENTRY_ID(e)] = k;
        p = append(text_buf, "SELL <");
        p = append_number(p, sell_qty);
        p = append(p, "> FOR $");
        append_number(p, v);
        print_text(BG, 1, 15, text_buf, BOLD);
    }
    print_text(BG, 1, 16,
               sell_qty                            ? "A:SELL  B:CANCEL"
               : listing_count && copies_of(e) > 1 ? "A:SELL   B:LEAVE"
                                                   : "NO SPARES  B:LEAVE",
               DIM);
}

// Start the scrolling news line again from the current headline
static void restart_ticker(void) {
    ticker_pos = ticker;
    clear_rect(BG, 0, 17, 32, 1);
    ticker_x = 0;
    ticker_half = 0;
    ticker_gap = 0;
    next_band1 = 0;
    market_ticked = market_has_news = 0;
}

// --- scene ---
void market_enter(void) BANKED {
    uint8_t i, j;
    song(3);
    SCREEN(market, MARKET, 20, 18);
    band1_line = 136;
    for (j = 0; j < 5; j++)
        for (i = 0; i < 12; i++)
            put_tile(BG, 1 + i, 2 + j, CHART_TILE_BASE + j * 12 + i, 7);
    print_text(BG, 1, 0, "MARKET", BOLD);
    build_listing();
    scroll_top = 0;
    sell_qty = chart_delay = coin_frames = 0;
    draw_list();
    draw_detail();
    draw_hint();
    money(BG, 0);
    restart_ticker();
}

void market_update(void) BANKED {
    uint8_t e = listing[selected], mx, id;
    if (shown_coins != progress.coins)
        money(BG, 0);

    // Scroll the news line one pixel every other loop, writing the next character off-screen
    if (ticker_half ^= 1) {
        ticker_x++;
        next_band1 = ticker_x;
        if (!(ticker_x & 7)) {
            uint8_t c = *ticker_pos;
            if (c)
                ticker_pos++;
            else {
                c = ' ';
                if (++ticker_gap > 22) {
                    ticker_gap = 0;
                    ticker_pos = ticker;
                }
            }
            put_tile(BG, ((ticker_x >> 3) + 21) & 31, 17, c - 32, TEXT_ATTR);
        }
    }
    if (market_ticked) {
        market_ticked = 0;
        sfx(FX_TICK);
        if (market_has_news)
            restart_ticker();
        chart_delay = 1;
        draw_list();
        draw_hint();

        // Redraw the chart a few loops after the selection settles, so scrolling the list stays
        // quick
    } else if (chart_delay && !--chart_delay)
        draw_detail();
    if (sell_qty) {
        mx = copies_of(e) - 1;
        if (PRESSED_OR_REPEATED(J_RIGHT | J_UP) && sell_qty < mx) {
            sell_qty++;
            sfx(FX_MOVE);
            draw_hint();
        }
        if (PRESSED_OR_REPEATED(J_LEFT | J_DOWN) && sell_qty > 1) {
            sell_qty--;
            sfx(FX_MOVE);
            draw_hint();
        }
        if (PRESSED(J_B)) {
            sell_qty = 0;
            sfx(FX_BACK);
            draw_hint();
        }
        if (PRESSED(J_A)) {
            uint32_t v = sale_value(e, sell_qty);
            char *p;
            id = ENTRY_ID(e);
            (ENTRY_GOLD(e) ? progress.gold : progress.own)[id] -= sell_qty;
            addcoins(v);
            progress.earned += v;
            progress.hist[id][progress.history_head] =
                (uint8_t)((uint16_t)(progress.market_level[id] + 282) >> 2);
            p = append(ticker, "Sold ");
            p = append_number(p, sell_qty);
            p = append(p, " ");
            p = append(p, prize_name[id]);
            p = append(p, " for $");
            p = append_number(p, v);
            append(p, ". Come again!");
            sell_qty = 0;
            sfx(FX_SELL);
            save();
            restart_ticker();
            draw_list();
            draw_hint();
            chart_delay = 1;
            coin_frames = 24;
        }
        return;
    }
    if (PRESSED(J_B | J_START)) {
        sfx(FX_BACK);
        next_scene = S_HUB;
        return;
    }
    if (!listing_count)
        return;
    if (PRESSED_OR_REPEATED(J_DOWN)) {
        selected = selected + 1 == listing_count ? 0 : selected + 1;
        sfx(FX_MOVE);
        draw_list();
        draw_hint();
        chart_delay = 4;
    }
    if (PRESSED_OR_REPEATED(J_UP)) {
        selected = selected ? selected - 1 : listing_count - 1;
        sfx(FX_MOVE);
        draw_list();
        draw_hint();
        chart_delay = 4;
    }
    if (PRESSED(J_A)) {
        if (copies_of(e) > 1) {
            sell_qty = 1;
            sfx(FX_OK);
            draw_hint();
        } else
            sfx(FX_NO);
    }
}

// A burst of coins after a sale
void market_draw(void) BANKED {
    if (coin_frames) {
        uint8_t i, k = 24 - coin_frames;
        coin_frames--;
        for (i = 0; i < 5; i++)
            draw_sprites(SP_COIN, 1, 128 + ((sine(i * 23) * coin_frames) >> 6), 40 - k + i * 5, 6);
    }
}
