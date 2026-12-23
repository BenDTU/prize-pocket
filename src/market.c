#pragma bank 255
// The prize market: live chart, price list and selling.
#include "core.h"
#define CH 8
static uint8_t li[60], ln, sel, off, qty, redraw, burst, tsx, thalf;
static const char *tp;
static uint8_t tgap;
#define ID(e) ((e) & 31)
#define GD(e) ((e) >> 7)
static uint8_t cnt(uint8_t e) {
    return GD(e) ? st.gold[ID(e)] : st.own[ID(e)];
}
static void sort(void) {
    uint8_t p, i;
    ln = 0;
    for (p = 0; p < 2; p++)
        for (i = 0; i < 30; i++) {
            if (st.gold[i] && (st.gold[i] > 1) != p)
                li[ln++] = i | 128;
            if (st.own[i] && (st.own[i] > 1) != p)
                li[ln++] = i;
        }
    if (sel >= ln)
        sel = ln ? ln - 1 : 0;
}
static uint32_t sell(uint8_t e, uint8_t n) {
    uint32_t s = 0;
    uint8_t id = ID(e);
    while (n--) {
        s += price(id, GD(e));
        st.x[id] -= 18;
        if (st.x[id] < -282)
            st.x[id] = -282;
    }
    return s;
}
static uint8_t lvl(uint8_t id, uint8_t back) {
    uint8_t p = st.hp;
    if (back >= st.hn)
        back = st.hn - 1;
    p = p >= back ? p - back : p + HIST - back;
    return st.hist[id][p];
}
static char dir(uint8_t id) {
    uint8_t a = lvl(id, 4), b = (uint8_t)((uint16_t)(st.x[id] + 282) >> 2);
    return b > a + 2 ? '^' : b + 2 < a ? '_' : '=';
}
static void list(void) {
    uint8_t r, n, e, y, sty;
    char *p, c[2];
    if (sel < off)
        off = sel;
    if (sel > off + 6)
        off = sel - 6;
    clr(BG, 0, 8, 20, 7);
    c[1] = 0;
    if (!ln) {
        ctr(BG, 10, "NOTHING HERE YET", PLAIN);
        ctr(BG, 12, "Win a prize first!", DIM);
        return;
    }
    for (r = 0; r < 7 && r + off < ln; r++) {
        e = li[r + off];
        n = cnt(e);
        y = 8 + r;
        sty = r + off == sel || n > 1 ? PLAIN : DIM;
        p = cat(sb, r + off == sel ? ">" : " ");
        if (GD(e))
            p = cat(p, "*");
        cat(p, prize_name[ID(e)]);
        sb[12] = 0;
        pr(BG, 0, y, sb, sty);
        if (n > 1) {
            p = cat(sb, "x");
            num(p, n - 1);
            pr(BG, 12, y, sb, sty);
        }
        num(sb, price(ID(e), GD(e)));
        n = (uint8_t)strlen(sb);
        pr(BG, 19 - n, y, sb, sty);
        c[0] = dir(ID(e));
        pr(BG, 19, y, c, c[0] == '^' ? PLAIN : DIM);
    }
}
static void show(void) { // chart is drawn into 60 tiles in work RAM, then sent in one vblank
    uint8_t e, id, i, n, y, v, lo = 52, hi = 87, mid, cy, py = 255, lx, a, z;
    int16_t pc;
    char *p;
    static uint8_t *q, *w;
    clr(BG, 15, 2, 4, 5);
    memset(STAGE, 0, 1024);
    if (ln) {
        e = li[sel];
        id = ID(e);
        n = st.hn;
        for (i = 0; i < n; i++) {
            v = lvl(id, i);
            if (v < lo)
                lo = v;
            if (v > hi)
                hi = v;
        }
        z = hi - lo;
        mid = 37 - (uint8_t)((uint16_t)(70 - lo) * 34 / z);
        for (i = 0; i < n; i++) {
            lx = (HIST - n + i) << 1;
            cy = 37 - (uint8_t)((uint16_t)(lvl(id, n - 1 - i) - lo) * 34 / z);
            if (py == 255)
                py = cy;
            a = 0xC0 >> (lx & 6);
            {
                uint8_t l = a & (a << 1), r1 = a & (a >> 1);
                uint8_t t0 = cy < py ? cy : py, t1 = cy < py ? py : cy;
                l = a ^ r1;
                q = STAGE + ((uint16_t)(lx >> 3) << 4);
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
            w = STAGE + ((uint16_t)i << 4) + (uint16_t)(mid >> 3) * 192 + ((mid & 7) << 1);
            w[0] |= 0x88;
            w[1] |= 0x88;
        }
        bcopy(BANK(as_prize), STAGE + 960, prize_bg + (uint16_t)id * 64, 64);
        for (i = 0; i < 4; i++)
            put(BG, 16 + (i & 1), 2 + (i >> 1), CH + 60 + i, GD(e) ? 6 : prize_pal[id]);
        p = cat(sb, "$");
        num(p, price(id, GD(e)));
        pr(BG, strlen(sb) > 4 ? 14 + 1 : 15, 4, sb, PLAIN);
        pc = (int16_t)(((uint32_t)exp_tab[(uint8_t)((uint16_t)(st.x[id] + 282) >> 2)] * 100) >> 8) -
             100;
        p = sb;
        if (pc < 0) {
            p = cat(p, "-");
            a = (uint8_t)-pc;
        } else {
            if (pc)
                p = cat(p, "+");
        }
        p = num(p, pc < 0 ? (uint16_t)-pc : (uint16_t)pc);
        cat(p, "%");
        pr(BG, 15, 5, sb, pc > 0 ? PLAIN : DIM);
        pr(BG, 15, 6, pc > 25 ? "SELL" : pc < -15 ? "WAIT" : "FAIR", DIM);
    }
    vstage(BGT(CH), 0, 64);
}
static void hint(void) {
    uint8_t e = li[sel];
    char *p;
    clr(BG, 0, 15, 20, 2);
    if (qty) {
        int16_t k = st.x[ID(e)];
        uint32_t v = sell(e, qty);
        st.x[ID(e)] = k;
        p = cat(sb, "SELL <");
        p = num(p, qty);
        p = cat(p, "> FOR $");
        num(p, v);
        pr(BG, 1, 15, sb, BOLD);
    }
    pr(BG, 1, 16,
       qty                ? "A:SELL  B:CANCEL"
       : ln && cnt(e) > 1 ? "A:SELL   B:LEAVE"
                          : "NO SPARES  B:LEAVE",
       DIM);
}
static void news(void) {
    tp = ticker;
    clr(BG, 0, 17, 32, 1);
    tsx = 0;
    thalf = 0;
    tgap = 0;
    n_band1 = 0;
    tick_new = tick_msg = 0;
}
void market_enter(void) BANKED {
    uint8_t i, j;
    song(3);
    SCREEN(market, MARKET, 20, 18);
    band1_at = 136;
    for (j = 0; j < 5; j++)
        for (i = 0; i < 12; i++)
            put(BG, 1 + i, 2 + j, CH + j * 12 + i, 7);
    pr(BG, 1, 0, "MARKET", BOLD);
    sort();
    off = 0;
    qty = redraw = burst = 0;
    list();
    show();
    hint();
    money(BG, 0);
    news();
}
void market_update(void) BANKED {
    uint8_t e = li[sel], mx, id;
    if (shown != st.coins)
        money(BG, 0);
    if (thalf ^= 1) {
        tsx++;
        n_band1 = tsx;
        if (!(tsx & 7)) {
            uint8_t c = *tp;
            if (c)
                tp++;
            else {
                c = ' ';
                if (++tgap > 22) {
                    tgap = 0;
                    tp = ticker;
                }
            }
            put(BG, ((tsx >> 3) + 21) & 31, 17, c - 32, TXA);
        }
    } // the ticker line scrolls on its own
    if (tick_new) {
        tick_new = 0;
        sfx(FX_TICK);
        if (tick_msg)
            news();
        redraw = 1;
        list();
        hint();
    } else if (redraw && !--redraw)
        show();
    if (qty) {
        mx = cnt(e) - 1;
        if (AGAIN(J_RIGHT | J_UP) && qty < mx) {
            qty++;
            sfx(FX_MOVE);
            hint();
        }
        if (AGAIN(J_LEFT | J_DOWN) && qty > 1) {
            qty--;
            sfx(FX_MOVE);
            hint();
        }
        if (HIT(J_B)) {
            qty = 0;
            sfx(FX_BACK);
            hint();
        }
        if (HIT(J_A)) {
            uint32_t v = sell(e, qty);
            char *p;
            id = ID(e);
            (GD(e) ? st.gold : st.own)[id] -= qty;
            addcoins(v);
            st.earned += v;
            st.hist[id][st.hp] = (uint8_t)((uint16_t)(st.x[id] + 282) >> 2);
            p = cat(ticker, "Sold ");
            p = num(p, qty);
            p = cat(p, " ");
            p = cat(p, prize_name[id]);
            p = cat(p, " for $");
            p = num(p, v);
            cat(p, ". Come again!");
            qty = 0;
            sfx(FX_SELL);
            save();
            news();
            list();
            hint();
            redraw = 1;
            burst = 24;
        }
        return;
    }
    if (HIT(J_B | J_START)) {
        sfx(FX_BACK);
        nxt = S_HUB;
        return;
    }
    if (!ln)
        return;
    if (AGAIN(J_DOWN)) {
        sel = sel + 1 == ln ? 0 : sel + 1;
        sfx(FX_MOVE);
        list();
        hint();
        redraw = 4;
    }
    if (AGAIN(J_UP)) {
        sel = sel ? sel - 1 : ln - 1;
        sfx(FX_MOVE);
        list();
        hint();
        redraw = 4;
    }
    if (HIT(J_A)) {
        if (cnt(e) > 1) {
            qty = 1;
            sfx(FX_OK);
            hint();
        } else
            sfx(FX_NO);
    }
}
void market_draw(void) BANKED {
    if (burst) {
        uint8_t i, k = 24 - burst;
        burst--;
        for (i = 0; i < 5; i++)
            spr(SP_COIN, 1, 128 + ((sn(i * 23) * burst) >> 6), 40 - k + i * 5, 6);
    }
}
