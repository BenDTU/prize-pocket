#pragma bank 255
// Title, how to play, the arcade floor and the ending.
#include "core.h"
static uint8_t q;
void title_enter(void) BANKED {
    song(1);
    SCREEN(title, TITLE, 32, 18);
    band1_at = 112;
    band2_at = 128;
    q = rn(12);
    {
        uint8_t i;
        for (i = 0; i < 30; i++)
            if (prize_rar[i] > 1 && !q--)
                break;
        q = i > 29 ? 9 : i;
    }
}
void title_update(void) BANKED {
    uint8_t b = (uint8_t)(T / 3);
    n_band1 = b;
    n_band2 = 255 - b;
    if ((T & 63) == 1)
        ctr(BG, 11, "PRESS START", BOLD);
    if ((T & 63) == 45)
        clr(BG, 0, 11, 20, 1);
    if (HIT(J_START | J_A)) {
        initrand(((uint16_t)DIV_REG << 8) | (uint8_t)T);
        sfx(FX_COIN);
        a_first = !st.met;
        nxt = st.met ? S_HUB : S_HOW;
    }
}
void title_draw(void) BANKED {
    int16_t y = 3 + (sn(T >> 2) >> 4) / 2;
    spr(SP_CABLE, 1, 136, y - 16, 7);
    spr(SP_OPEN, 3, 128, y, 7);
    prize(q, 0, 132, y + 7);
}

static uint8_t pg;
static const uint8_t hq[4][2] = {{0, 21}, {10, 24}, {9, 29}, {4, 26}};
static void page(void) {
    char t[19];
    uint8_t i, k = pg * 9;
    box(BG, 0, 0, 20, 18);
    for (i = 0; i < 9; i++) {
        bcopy(BANK(as_desc), t, how_text[k + i], 19);
        if (i)
            pr(BG, 1, 4 + i, t, PLAIN);
        else
            ctr(BG, 2, t, BOLD);
    }
    {
        char *p = num(sb, pg + 1);
        cat(p, a_first ? "/4  A:NEXT" : "/4  A:NEXT B:BACK");
        ctr(BG, 15, sb, DIM);
    }
}
void how_enter(void) BANKED {
    SCREEN(how, HOW, 20, 18);
    pg = 0;
    page();
}
static void how_end(void) {
    if (a_first) {
        st.met = 1;
        save();
    }
    a_first = 0;
    nxt = S_HUB;
}
void how_update(void) BANKED {
    if (a_first ? HIT(J_START) : HIT(J_B)) {
        sfx(FX_BACK);
        how_end();
        return;
    }
    if (HIT(J_A | J_RIGHT)) {
        if (pg < 3) {
            pg++;
            sfx(FX_MOVE);
            page();
        } else {
            sfx(FX_OK);
            how_end();
        }
    }
    if (HIT(J_LEFT) && pg) {
        pg--;
        sfx(FX_MOVE);
        page();
    }
}
void how_draw(void) BANKED {
    uint8_t b = (uint8_t)(sn((uint8_t)T >> 1 & 31) >> 5);
    prize(hq[pg][0], 0, 10, 13 - b);
    prize(hq[pg][1], 0, 134, 13 - b);
}

static int16_t hx = 26 << 4;
static uint8_t sel, walk, flip, opt, o, sure;
static const char *const booth[5] = {"SNACK SHACK", "CRITTER COVE", "COSMIC CLAW", "PRIZE SHELF",
                                     "MARKET"};
static void label(void) {
    char *p;
    uint8_t n;
    clr(WN, 1, 1, 18, 2);
    pr(WN, 1, 1, booth[sel], PLAIN);
    if (sel < 3) {
        if (is_open(sel)) {
            p = cat(sb, "$");
            p = num(p, set_cost[sel]);
            p = cat(p, " A PLAY  ");
            p = num(p, setn(sel));
            cat(p, "/10");
        } else {
            p = cat(sb, "FIND ");
            p = num(p, set_need[sel] - uniq());
            cat(p, " MORE");
        }
    } else if (sel == 3) {
        p = num(sb, uniq());
        cat(p, "/30 FOUND");
    } else {
        n = spare();
        if (n) {
            p = num(sb, n);
            cat(p, " TO SELL");
        } else
            cat(sb, "NO SPARES YET");
    }
    pr(WN, 1, 2, sb, DIM);
    money(WN, 1);
}
void hub_enter(void) BANKED {
    uint8_t i, n;
    song(1);
    SCREEN(hub, HUB, 32, 14);
    for (i = 1; i < 3; i++)
        if (!is_open(i)) {
            maprect(BANK(as_scr_hub), hub_lock_map, hub_lock_at, 1 + i * 6, 3, 5, 9);
            {
                uint8_t y, x;
                for (y = 3; y < 12; y++)
                    for (x = 1 + i * 6; x < 6 + i * 6; x++)
                        MB_A[(uint16_t)y * 32 + x] = (MB_A[(uint16_t)y * 32 + x] & 0xF8) | i;
            }
            bcopy(BANK(as_scr_hub), bgo + i * 8, hub_grey, 8);
        }
    n = uniq();
    n = n > 19 ? 3 : n > 9 ? 2 : n ? 1 : 0;
    maprect(BANK(as_scr_hub), hub_shelf_map + n * 45, 0, 19, 3, 5, 9);
    n_wy = 112;
    box(WN, 0, 0, 20, 4);
    opt = 0;
    walk = 0;
    sel = 255;
    hub_new = 1;
}
static void menu(void) {
    static const char *const t[5] = {"HOW TO PLAY", "MUSIC   ", "SOUND   ", "ERASE SAVE", "BACK"};
    uint8_t i;
    char *p;
    clr(WN, 1, 3, 18, 8);
    for (i = 0; i < 5; i++) {
        p = cat(sb, i == o ? ">" : " ");
        p = cat(p, i == 3 && sure ? "ERASE ALL? A:YES" : t[i]);
        if (i == 1)
            cat(p, st.music ? "ON" : "OFF");
        if (i == 2)
            cat(p, st.sfx ? "ON" : "OFF");
        pr(WN, 1, 3 + i, sb, i == o ? PLAIN : DIM);
    }
    p = cat(sb, "PLAYS ");
    p = num(p, st.plays);
    p = cat(p, " WINS ");
    num(p, st.wins);
    sb[18] = 0;
    pr(WN, 1, 9, sb, DIM);
    p = cat(sb, "EARNED $");
    num(p, st.earned);
    pr(WN, 1, 10, sb, DIM);
}
static void options(void) {
    if (AGAIN(J_DOWN)) {
        o = o == 4 ? 0 : o + 1;
        sure = 0;
        sfx(FX_MOVE);
        menu();
    }
    if (AGAIN(J_UP)) {
        o = o ? o - 1 : 4;
        sure = 0;
        sfx(FX_MOVE);
        menu();
    }
    if (HIT(J_B | J_START) || (HIT(J_A) && o == 4)) {
        sfx(FX_BACK);
        opt = sure = 0;
        clr(WN, 0, 0, 20, 13);
        box(WN, 0, 0, 20, 4);
        n_wy = 112;
        label();
        return;
    }
    if (HIT(J_A)) {
        if (o == 0) {
            sfx(FX_OK);
            a_first = 0;
            nxt = S_HOW;
            return;
        }
        if (o == 1) {
            st.music ^= 1;
            save();
        }
        if (o == 2) {
            st.sfx ^= 1;
            save();
        }
        if (o == 3) {
            if (sure) {
                uint8_t m = st.music, f = st.sfx;
                fresh();
                st.music = m;
                st.sfx = f;
                shown = st.coins;
                save();
                sfx(FX_SLIP);
                hx = 26 << 4;
                nxt = S_TITLE;
                return;
            }
            sure = 1;
        }
        sfx(FX_OK);
        menu();
    }
}
void hub_update(void) BANKED {
    uint8_t s;
    int16_t c;
    if (opt) {
        options();
        return;
    }
    if (keys & (J_LEFT | J_RIGHT)) {
        walk++;
        if (keys & J_LEFT) {
            flip = 1;
            hx -= 27;
            if (hx < 64)
                hx = 64;
        } else {
            flip = 0;
            hx += 27;
            if (hx > 224 << 4)
                hx = 224 << 4;
        }
    } else
        walk = 0;
    c = (hx >> 4) - 72;
    n_scx = c < 0 ? 0 : c > 88 ? 88 : (uint8_t)c;
    s = (uint8_t)((hx >> 4) + 2) / 48;
    if (s > 4)
        s = 4;
    if (s != sel) {
        sel = s;
        label();
        if (!hub_new)
            sfx(FX_MOVE);
        hub_new = 0;
    }
    if (shown != st.coins)
        money(WN, 1);
    if (HIT(J_A | J_UP)) {
        if (sel < 3) {
            if (is_open(sel)) {
                sfx(FX_OK);
                a_m = sel;
                nxt = S_CRANE;
            } else
                sfx(FX_NO);
        } else {
            sfx(FX_OK);
            nxt = sel == 3 ? S_SHELF : S_MARKET;
        }
    }
    if (HIT(J_START | J_SELECT)) {
        sfx(FX_OK);
        opt = 1;
        o = 0;
        sure = 0;
        box(WN, 0, 0, 20, 13);
        ctr(WN, 1, "OPTIONS", BOLD);
        menu();
        n_wy = 40;
    }
}
void hub_draw(void) BANKED {
    int16_t x = (hx >> 4) - n_scx;
    if (opt)
        return;
    spr(walk ? (walk & 8 ? SP_WALKA : SP_WALKB) : SP_KID, 2, x, 93, walk && flip ? 0x20 : 0);
    if (sel < 5)
        spr(SP_DOWN, 1, (int16_t)sel * 48 + 25 - n_scx, 17 + (sn((uint8_t)T >> 1 & 31) >> 5), 1);
}
void end_enter(void) BANKED {
    char *p;
    song(1);
    st.done = 1;
    save();
    SCREEN(end, END, 20, 18);
    ctr(BG, 2, "ALL 30 FOUND!", BOLD);
    ctr(BG, 4, "The shelf is full.", PLAIN);
    p = num(sb, st.plays);
    p = cat(p, " PLAYS ");
    p = num(p, st.wins);
    cat(p, " WINS");
    ctr(BG, 14, sb, PLAIN);
    p = cat(sb, "$");
    p = num(p, st.earned);
    cat(p, " EARNED");
    ctr(BG, 15, sb, PLAIN);
    ctr(BG, 17, "A:KEEP PLAYING", PLAIN);
}
void end_update(void) BANKED {
    if (T > 60 && HIT(J_A | J_START))
        nxt = S_HUB;
}
void end_draw(void) BANKED {
    uint8_t r, i, b = (uint8_t)(T / 192) << 2, h = (uint8_t)((T >> 1) % 192);
    for (r = 0; r < 3; r++)
        for (i = 0; i < 4; i++) {
            uint16_t x = (r & 1 ? 192 - h : h) + i * 48;
            while (x >= 192)
                x -= 192;
            prize((uint8_t)((uint16_t)b + r * 10 + i * 3) % 30, 0, (int16_t)x - 16,
                  44 + r * 22 - (sn(((uint8_t)(T >> 1) + (i << 3)) & 31) >> 4));
        }
}
