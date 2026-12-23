#pragma bank 255
// Prize reveal and the collection shelf.
#include "core.h"
static uint8_t pal, fin;
static uint16_t rays[3];
static const char *const stars[4] = {"*", "**", "***", "****"};
static const char *const rar[4] = {"* COMMON", "** UNCOMMON", "*** RARE", "**** EPIC"};
static void desc(uint8_t i, char *t) {
    bcopy(BANK(as_desc), t, prize_desc[i], 19);
}
void get_enter(void) BANKED {
    uint8_t id = a_id, g = a_g, set = id / 10, nu = !has(id), n0 = uniq(), full = setn(set) == 10,
            i, done, op = 0;
    uint16_t bonus;
    char d[19], *p;
    SCREEN(win, WIN, 20, 11);
    pal = g ? 6 : prize_pal[id];
    if (g) {
        if (st.gold[id] < 99)
            st.gold[id]++;
    } else if (st.own[id] < 99)
        st.own[id]++;
    st.wins++;
    bonus = nu ? set_cost[set] : 0;
    done = !full && setn(set) == 10;
    if (done)
        bonus += set_cost[set] * 10;
    addcoins(bonus);
    for (i = 1; i < 3; i++)
        if (n0 < set_need[i] && uniq() >= set_need[i])
            op = i;
    save();
    fin = uniq() == 30 && !st.done;
    song(0);
    sfx(prize_rar[id] > 1 || g || done ? FX_EPIC : FX_WIN);
    for (i = 0; i < 3; i++) {
        const uint8_t *r = ray_pal + pal * 6 + i * 2;
        rays[i] = r[0] | (uint16_t)r[1] << 8;
        setcol(i, rays[i]);
    }
    setcol(3, 0x77FF);
    for (i = 0; i < 16; i++) {
        static const uint8_t ord[16] = {0, 4, 1, 5, 2, 6, 3, 7, 8, 12, 9, 13, 10, 14, 11, 15};
        bcopy(BANK(as_big), STAGE + (uint16_t)i * 16,
              prize_big + (uint16_t)id * 256 + (uint16_t)ord[i] * 16, 16);
    }
    vstage(OBT(SP_BIG), 0, 16);
    box(BG, 0, 10, 20, 8);
    p = cat(sb, g ? "GOLD " : "");
    cat(p, prize_name[id]);
    ctr(BG, 11, sb, BOLD);
    ctr(BG, 12, stars[prize_rar[id]], PLAIN);
    desc(id << 1, d);
    ctr(BG, 13, d, DIM);
    desc((id << 1) + 1, d);
    ctr(BG, 14, d, DIM);
    if (done || nu) {
        p = cat(sb, done ? "SET DONE! +$" : "NEW PRIZE! +$");
        num(p, bonus);
    } else {
        p = cat(sb, "YOU HAVE ");
        num(p, has(id));
    }
    ctr(BG, 15, sb, PLAIN);
    if (op) {
        p = cat(sb, set_name[op]);
        cat(p, " OPEN!");
    } else if (nu)
        cat(sb, a_lucky ? "LUCKY DROP!" : "ON YOUR SHELF");
    else if ((g ? st.gold : st.own)[id] > 1) {
        p = cat(sb, "SELLS FOR $");
        num(p, price(id, g));
    } else
        cat(sb, "KEEP IT!");
    sb[18] = 0;
    ctr(BG, 16, sb, DIM);
}
void get_update(void) BANKED {
    if (!((uint8_t)T & 7)) {
        uint8_t i, k = (uint8_t)((T >> 3) % 3);
        for (i = 0; i < 3; i++) {
            setcol(i, rays[k]);
            if (++k == 3)
                k = 0;
        }
    }
    if (T > 40 && HIT(J_A | J_B | J_START)) {
        sfx(FX_OK);
        nxt = fin ? S_END : S_CRANE;
    }
}
void get_draw(void) BANKED {
    uint8_t i, y = 32;
    if (T < 30)
        y -= (uint8_t)((uint16_t)(sn(((uint8_t)T * 2 / 3 + 16) & 31)) * (30 - (uint8_t)T) >> 6);
    for (i = 0; i < 2; i++)
        spr(SP_BIG + (i << 3), 4, 64, y + (i << 4), pal);
    for (i = 0; i < 6; i++) {
        uint8_t a = (uint8_t)(i * 11 + (T >> 2));
        int16_t r = 34 + (sn((uint8_t)(T >> 1) + i * 20) >> 4);
        spr(SP_SPARK, 1, 76 + ((sn(a + 16) * r) >> 6), 44 + ((sn(a) * r) >> 6), 6);
    }
}

static uint8_t set, cur;
static void flat(uint8_t *p, uint8_t n, uint8_t c) {
    n <<= 3;
    while (n--) {
        uint8_t v = p[0] | p[1];
        *p++ = c & 1 ? v : 0;
        *p++ = c & 2 ? v : 0;
    }
} // silhouette
static void info(void) {
    uint8_t id = set * 10 + cur, n = has(id), i, at = n ? (st.gold[id] ? 6 : prize_pal[id]) : 7;
    char *p, d[19];
    bcopy(BANK(as_big), STAGE, prize_big + (uint16_t)id * 256, 256);
    if (!n)
        flat(STAGE, 16, 1);
    vstage(BGT(56), 0, 16);
    box(BG, 0, 10, 20, 8);
    for (i = 0; i < 16; i++)
        put(BG, 1 + (i & 3), 11 + (i >> 2), 56 + i, at);
    pr(BG, 6, 11, n ? prize_name[id] : "???", BOLD);
    pr(BG, 6, 12, rar[prize_rar[id]], PLAIN);
    if (n) {
        p = cat(sb, "OWN ");
        p = num(p, st.own[id]);
        if (st.gold[id]) {
            p = cat(p, " GOLD ");
            num(p, st.gold[id]);
        }
        pr(BG, 6, 13, sb, DIM);
        p = cat(sb, "WORTH $");
        num(p, price(id, 0));
        pr(BG, 6, 14, sb, DIM);
        desc(id << 1, d);
        pr(BG, 1, 15, d, PLAIN);
        desc((id << 1) + 1, d);
        pr(BG, 1, 16, d, PLAIN);
    } else
        pr(BG, 1, 15, "Still in the crane", PLAIN);
}
static void page(void) {
    uint8_t i, j, n = setn(set), id = set * 10;
    char *p;
    clr(BG, 0, 0, 20, 2);
    put(BG, 1, 0, '<' - 32, TXA);
    put(BG, 18, 0, '>' - 32, TXA);
    ctr(BG, 0, set_name[set], BOLD);
    if (n || is_open(set)) {
        p = num(sb, n);
        cat(p, n == 10 ? "/10 COMPLETE!" : "/10 FOUND");
    } else
        cat(sb, "NOT OPEN YET");
    ctr(BG, 1, sb, PLAIN);
    bcopy(BANK(as_prize), STAGE, prize_bg + (uint16_t)id * 64, 640);
    for (i = 0; i < 10; i++)
        if (!has(id + i))
            flat(STAGE + (uint16_t)i * 64, 4, 2);
    vstage(BGT(16), 0, 40);
    for (i = 0; i < 10; i++) {
        uint8_t q = id + i, at = has(q) ? (st.gold[q] ? 6 : prize_pal[q]) : 7;
        for (j = 0; j < 4; j++)
            put(BG, 1 + (i % 5) * 4 + (j & 1), (i > 4 ? 7 : 3) + (j >> 1), 16 + i * 4 + j, at);
    }
    info();
}
void shelf_enter(void) BANKED {
    song(1);
    SCREEN(shelf, SHELF, 20, 10);
    page();
}
void shelf_update(void) BANKED {
    int8_t d = 0;
    if (HIT(J_B | J_START)) {
        sfx(FX_BACK);
        nxt = S_HUB;
        return;
    }
    if (AGAIN(J_RIGHT))
        d = 1;
    if (AGAIN(J_LEFT))
        d = -1;
    if (d) {
        uint8_t r = cur > 4 ? 5 : 0;
        int8_t c = (int8_t)(cur - r) + d;
        if (c < 0) {
            set = set ? set - 1 : 2;
            cur = r + 4;
            sfx(FX_OK);
            page();
        } else if (c > 4) {
            set = set == 2 ? 0 : set + 1;
            cur = r;
            sfx(FX_OK);
            page();
        } else {
            cur = r + c;
            sfx(FX_MOVE);
            info();
        }
    }
    if (HIT(J_UP | J_DOWN)) {
        cur = cur > 4 ? cur - 5 : cur + 5;
        sfx(FX_MOVE);
        info();
    }
}
void shelf_draw(void) BANKED {
    uint8_t b = (uint8_t)T >> 4 & 1, w = 14 + b + b;
    int16_t x = (cur % 5) * 32 + 5 - b, y = (cur > 4 ? 52 : 20) - b;
    spr(SP_CORNER, 1, x, y, 6);
    spr(SP_CORNER, 1, x + w, y, 0x26);
    spr(SP_UNDER, 1, x, y + w - 8, 6);
    spr(SP_UNDER, 1, x + w, y + w - 8, 0x26);
}
