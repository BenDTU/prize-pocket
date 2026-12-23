#pragma bank 255
// The crane. Positions are 9.7 fixed point pixels: x across, g depth on the floor, h height of the
// claw.
#include "core.h"
#define P(n) ((int16_t)((n) * 128))
#define FL 7
#define PB 80 // prize tiles start here
enum { IDLE, MOVE, DROP, CLOSE, LIFT, CARRY, OPEN };
static uint8_t s, m, base, grip, perfect, moved, won, wonlucky, dropped, near, jit, over, cd0;
static uint16_t t, tm;
static int16_t x, g, h, vx, vg, sw, sv;
static uint16_t slipat;
static uint8_t holdon, fallon;
static Pit hold, fq;
static uint8_t tbest, tdist;
static int16_t fx, fg, fh, fv;
static uint8_t fn, fin;
static int32_t px, pg, sx, sg;
static uint8_t steps, stp;
static const uint8_t *const cmap[3] = {crane0_map, crane1_map, crane2_map};
static const uint8_t *const cat_[3] = {crane0_at, crane1_at, crane2_at};
static uint8_t cbank;
static const char *const weight[4] = {"LIGHT", "MEDIUM", "HEAVY", "VERY HEAVY"};
static const uint8_t penal[4] = {0, 15, 33, 51};

static void msg(const char *a, const char *b) {
    clr(WN, 1, 1, 18, 2);
    pr(WN, 1, 1, a, PLAIN);
    pr(WN, 1, 2, b, DIM);
}
static uint8_t bad(uint8_t tx, uint8_t ty) {
    return tx < 5 && ty > 9;
}
static void floor_(void) { // resting prizes are background tiles; nearer rows are drawn last
    uint8_t ty, i, j, n = st.npit[m];
    Pit *p;
    maprect(cbank, cmap[m] + 140, cat_[m] + 140, 0, FL, 20, 7);
    for (ty = FL; ty < 13; ty++)
        for (p = st.pit[m], i = n; i; i--, p++)
            if (p->ty == ty) {
                uint8_t a = p->g ? 6 : prize_pal[p->id], q = PB + (p->id - base) * 4;
                for (j = 0; j < 4; j++)
                    put(BG, p->tx + (j & 1), ty + (j >> 1), q + j, a);
            }
}
static uint8_t restock(void) {
    uint8_t n = st.npit[m], i, r, rar, id, tx, ty, ep = 0, c;
    uint16_t k;
    Pit *p;
    if (n >= 10)
        return 0;
    for (i = 0; i < n; i++)
        if (prize_rar[st.pit[m][i].id] == 3)
            ep = 1;
    for (k = 0; n < PITMAX && k < 400; k++) {
        r = rand();
        rar = r < 9 ? 3 : r < 38 ? 2 : r < 110 ? 1 : 0;
        if (rar == 3 && ep)
            continue;
        if (rar > 1) {
            tx = 9 + rn(9);
            ty = FL + rn(4);
        } else {
            tx = 1 + rn(17);
            ty = FL + rn(6);
        }
        if (bad(tx, ty))
            continue;
        c = k < 150 ? 2 : 1;
        for (i = 0, p = st.pit[m]; i < n; i++, p++) {
            int8_t dx = p->tx - tx, dy = p->ty - ty;
            if (dx < 2 && dx > -2 && dy < (int8_t)c && dy > -(int8_t)c)
                break;
        }
        if (i < n)
            continue;
        c = (uint8_t)rand() < 102;
        for (i = 0; i < 60; i++) {
            id = base + rn(10);
            if (prize_rar[id] == rar && (!c || i > 30 || !has(id)))
                break;
        }
        if (i == 60)
            continue;
        p->id = id;
        p->g = (uint8_t)rand() < 8;
        p->tx = tx;
        p->ty = ty;
        n++;
        if (rar == 3)
            ep = 1;
    }
    st.npit[m] = n;
    return 1;
}
static void idle(const char *note) {
    char *p;
    s = IDLE;
    t = 0;
    if (st.coins >= set_cost[m]) {
        p = cat(sb, "$");
        p = num(p, set_cost[m]);
        cat(p, " A PLAY");
        msg(note ? note : sb, "A:PLAY  B:LEAVE");
    } else if (st.coins < 10 && !spare()) {
        addcoins(30);
        save();
        sfx(FX_COIN);
        msg(note ? note : "ON THE HOUSE", "HERE IS $30. A:OK");
    } else
        msg(note ? note : "NEED COINS", spare() ? "SELL YOUR SPARES" : "TRY A CHEAPER ONE");
    money(WN, 1);
}
static uint8_t
target(void) { // nearest prize under the claw; tbest is its index, tdist the squared distance
    uint8_t i, n = st.npit[m];
    int16_t cx = (x + sw) >> 6, cg = g >> 6;
    uint16_t best = 576;
    Pit *p = st.pit[m];
    for (i = 0; i < n; i++, p++) {
        int16_t dx = cx - ((int16_t)p->tx * 16 + 16), dz;
        uint16_t d;
        if (dx > 23 || dx < -23)
            continue;
        dz = cg - ((int16_t)p->ty * 16 + 28);
        if (dz > 23 || dz < -23)
            continue;
        d = (uint16_t)(dx * dx) + (((uint16_t)(dz * dz) * 85u) >> 6);
        if (d < best) {
            best = d;
            tbest = i;
        }
    }
    if (best == 576)
        return 0;
    tdist = (uint8_t)(best >> 2);
    return 1;
}
static void swing(int16_t push) {
    sv -= ((sw * 6) >> 8) + ((sv * 9) >> 8) + push;
    sw += sv;
}
void crane_enter(void) BANKED {
    m = a_m;
    base = m * 10;
    song(2);
    if (m == 0) {
        SCREEN(crane0, CRANE0, 20, 14);
        cbank = BANK(as_scr_crane0);
    } else if (m == 1) {
        SCREEN(crane1, CRANE1, 20, 14);
        cbank = BANK(as_scr_crane1);
    } else {
        SCREEN(crane2, CRANE2, 20, 14);
        cbank = BANK(as_scr_crane2);
    }
    vtiles(BANK(as_prize), prize_bg + (uint16_t)base * 64, BGT(PB), 0, 40);
    n_wy = 112;
    box(WN, 0, 0, 20, 4);
    {
        uint8_t i;
        for (i = 0; i < 20; i++)
            MW_A[i] |= 0x80;
    }
    restock();
    floor_();
    x = P(20);
    g = P(104);
    h = P(34);
    vx = vg = sw = sv = 0;
    holdon = fallon = won = dropped = jit = 0;
    idle(0);
}
static void letgo(uint8_t chute) {
    fq = hold;
    fx = x + sw;
    fg = g;
    fh = h - P(6);
    fv = 0;
    fn = 0;
    fin = chute || (fx < P(35) && g > P(92));
    wonlucky = !chute;
    holdon = 0;
    fallon = 1;
    jit = 0;
}
static void fall(void) {
    uint8_t i, tx, ty, n;
    fv += 20;
    fh -= fv;
    if (fin) {
        fx += (P(20) - fx) / 5;
        fg += (P(104) - fg) / 5;
        if (fh < P(-14)) {
            won = 1;
            dropped = 0;
            fallon = 0;
            sfx(FX_THUD);
            msg(wonlucky ? "LUCKY DROP!" : "IN THE CHUTE!", "");
        }
        return;
    }
    if (fh <= 0) {
        fh = 0;
        if (fn++ < 2) {
            fv = -(int16_t)(((int32_t)fv * 102) >> 8);
            sfx(FX_THUD);
            return;
        }
        {
            int16_t a = ((fx + P(4)) >> 10) - 2 + rn(3), b = (fg - P(10)) >> 10;
            tx = a < 1 ? 1 : a > 17 ? 17 : (uint8_t)a;
            ty = b < FL ? FL : b > 12 ? 12 : (uint8_t)b;
        }
        if (bad(tx, ty))
            tx = 5;
        n = st.npit[m];
        for (i = 0; i < n; i++)
            if (st.pit[m][i].tx == tx && st.pit[m][i].ty == ty) {
                tx = tx < 17 ? tx + 1 : 9;
                i = 255;
            }
        fq.tx = tx;
        fq.ty = ty;
        if (n < PITMAX) {
            st.pit[m][n] = fq;
            st.npit[m]++;
        }
        fallon = 0;
        floor_();
        save();
    }
}
static void slip(uint8_t p) {
    if (!holdon)
        return;
    if (p > slipat) {
        sfx(FX_SLIP);
        dropped = 1;
        letgo(0);
        msg("IT SLIPPED!", "");
        return;
    }
    jit = slipat < 256 && slipat - p < 38 ? (uint8_t)(t >> 1) & 1 : 0;
}
static void close_(uint8_t q) {
    int16_t v;
    uint8_t i, n;
    char *p;
    won = 0;
    slipat = 999;
    holdon = 0;
    if (!q || over > 16) {
        msg(q ? "TOO EARLY!" : "MISSED!", "");
        return;
    }
    hold = st.pit[m][tbest];
    v = 87 + acc_tab[tdist] +
        (perfect    ? 51
         : over > 8 ? -36
                    : 0) -
        penal[prize_rar[hold.id]] + (setn(m) == 10 ? 15 : 0) + (int16_t)rn(88) - 44;
    if (v < 0)
        v = 0;
    if (v < 174)
        slipat = slip_tab[(uint8_t)v];
    holdon = 1;
    n = --st.npit[m];
    for (i = tbest; i < n; i++)
        st.pit[m][i] = st.pit[m][i + 1];
    floor_();
    p = cat(sb, "GRIP ");
    n = v >= 256 ? 10 : (uint8_t)((v * 10 + 128) >> 8);
    if (!n)
        n = 1;
    for (i = 0; i < 10; i++)
        *p++ = i < n ? '#' : '-';
    *p = 0;
    msg(perfect ? "PERFECT GRIP!" : v > 192 ? "GOT IT!" : "HOLD ON...", sb);
}
static uint8_t isq(uint16_t v) {
    uint8_t r = 0;
    while ((uint16_t)(r + 1) * (r + 1) <= v)
        r++;
    return r;
}
void crane_update(void) BANKED {
    uint8_t q, c = set_cost[m];
    int16_t ox;
    char b[4];
    t++;
    if (fallon)
        fall();
    {
        uint8_t bl = (uint8_t)T >> 4 & 1, i;
        uint8_t *d = bgp + 60;
        static uint8_t last;
        if (bl != last) {
            last = bl;
            for (i = 0; i < 2; i++) {
                q = d[i];
                d[i] = d[i + 2];
                d[i + 2] = q;
            }
        }
    } // chasing lights
    if (s == IDLE && shown != st.coins)
        money(WN, 1);
    switch (s) {
    case IDLE:
        swing(0);
        if (HIT(J_B)) {
            sfx(FX_BACK);
            nxt = S_HUB;
            return;
        }
        if (HIT(J_A) && t > 8) {
            if (st.coins < c) {
                if (st.coins < 10 && !spare())
                    idle(0);
                else
                    sfx(FX_NO);
                return;
            }
            st.coins -= c;
            shown = st.coins;
            st.plays++;
            q = restock();
            if (q)
                floor_();
            save();
            sfx(FX_COIN);
            s = MOVE;
            t = 0;
            tm = 1200;
            near = 254;
            moved = 0;
            dropped = 0;
            msg(q ? "RESTOCKED!" : "GO!", "A:DROP CLAW");
        }
        break;
    case MOVE:
        ox = vx;
        if (keys & J_RIGHT)
            vx += 12;
        else if (keys & J_LEFT)
            vx -= 12;
        else
            vx -= vx / 5 + (vx > 0) - (vx < 0);
        if (vx > 122)
            vx = 122;
        if (vx < -122)
            vx = -122;
        if (keys & J_DOWN)
            vg += 10;
        else if (keys & J_UP)
            vg -= 10;
        else
            vg -= vg / 5 + (vg > 0) - (vg < 0);
        if (vg > 96)
            vg = 96;
        if (vg < -96)
            vg = -96;
        x += vx;
        if (x < P(18)) {
            x = P(18);
            vx = 0;
        }
        if (x > P(144)) {
            x = P(144);
            vx = 0;
        }
        g += vg;
        if (g < P(68)) {
            g = P(68);
            vg = 0;
        }
        if (g > P(110)) {
            g = P(110);
            vg = 0;
        }
        swing(((vx - ox) * 218) >> 8);
        if (keys & 0x0F) {
            moved = 1;
            if (!((uint8_t)t & 15))
                sfx(FX_CREAK);
        }
        tm--;
        if (moved && !((uint8_t)t & 3)) {
            uint8_t k = 255;
            if (target()) {
                Pit *p = &st.pit[m][tbest];
                k = p->id | (p->g ? 128 : 0);
            }
            if (k != near) {
                near = k;
                if (k == 255)
                    msg("", "A:DROP CLAW");
                else {
                    char *p;
                    q = k & 31;
                    p = cat(sb, k & 128 ? "GOLD! " : "");
                    if (has(q)) {
                        p = cat(p, "HAVE ");
                        p = num(p, has(q));
                    } else
                        p = cat(p, "NEW");
                    p = cat(p, "  ");
                    cat(p, weight[prize_rar[q]]);
                    sb[18] = 0;
                    msg("", sb);
                    if (k & 128) {
                        pr(WN, 1, 1, "*", PLAIN);
                        pr(WN, 2, 1, prize_name[q], PLAIN);
                    } else
                        pr(WN, 1, 1, prize_name[q], PLAIN);
                }
            }
        }
        q = (uint8_t)((tm + 59) / 60);
        b[0] = q > 9 ? '0' + q / 10 : ' ';
        b[1] = '0' + q % 10;
        b[2] = 0;
        pr(WN, 17, 1, b, q < 6 ? BOLD : PLAIN);
        if (tm < 360 && tm % 60 == 0)
            sfx(FX_TIME);
        if ((HIT(J_A) && t > 8) || !tm) {
            s = DROP;
            t = 0;
            vx = vg = 0;
            sfx(FX_DROP);
            msg("", "A:GRAB NOW");
        }
        break;
    case DROP:
        swing(0);
        sw -= sw >> 6;
        h -= 79;
        q = target();
        ox = q ? P(6) : 0;
        {
            uint8_t early = HIT(J_A) && t > 5;
            if (h <= ox || early) {
                if (h < ox)
                    h = ox;
                over = early && h > P(6) ? (uint8_t)((h - P(6)) >> 7) : 0;
                perfect = early && q && over <= 8;
                s = CLOSE;
                t = 0;
                sfx(perfect ? FX_PERFECT : FX_GRAB);
                close_(q);
            }
        }
        break;
    case CLOSE:
        if (t > 22) {
            s = LIFT;
            t = 0;
        }
        break;
    case LIFT:
        h += 77;
        swing(0);
        if (h >= P(34))
            h = P(34);
        slip((uint8_t)(((h - P(6)) >> 5) * 11 >> 4)); // 0..77 of 256
        if (h >= P(34)) {
            int16_t ax = (P(20) - x) >> 7, ag = (P(104) - g) >> 7;
            uint8_t d = isq((uint16_t)(ax * ax) + (uint16_t)(ag * ag));
            s = CARRY;
            t = 0;
            stp = 0;
            steps = (uint8_t)(((uint16_t)d * 135) >> 7);
            if (!steps)
                steps = 1;
            px = (int32_t)x << 8;
            pg = (int32_t)g << 8;
            sx = (((int32_t)P(20) - x) << 8) / steps;
            sg = (((int32_t)P(104) - g) << 8) / steps;
        }
        break;
    case CARRY:
        if (stp < steps) {
            stp++;
            px += sx;
            pg += sg;
            x = (int16_t)(px >> 8);
            g = (int16_t)(pg >> 8);
            if (!((uint8_t)t & 15))
                sfx(FX_CREAK);
            swing(t < 3 ? 64 : 0);
            slip((uint8_t)(77 + (uint16_t)stp * 178 / steps));
        } else {
            x = P(20);
            g = P(104);
            swing(0);
            if ((sw < 192 && sw > -192) || t > 400) {
                s = OPEN;
                t = 0;
                if (holdon) {
                    sfx(FX_GRAB);
                    letgo(1);
                }
            }
        }
        break;
    case OPEN:
        swing(0);
        if (t > 24 && !fallon) {
            if (won) {
                a_id = fq.id;
                a_g = fq.g;
                a_lucky = wonlucky;
                nxt = S_GET;
                won = 0;
                return;
            }
            sfx(FX_LOSE);
            idle(dropped ? "SO CLOSE!" : "NO LUCK");
            dropped = 0;
        }
        break;
    }
}
void crane_draw(void) BANKED {
    int16_t cx = (x + sw + 64) >> 7, gx = (x + 64) >> 7, gy = g >> 7, top = gy - 14 - (h >> 7), y;
    int8_t lean = (int8_t)(cx - gx);
    uint8_t k;
    spr((s == CLOSE && t > 6) || s == LIFT || s == CARRY ? (holdon ? SP_SHUT : SP_EMPTY) : SP_OPEN,
        3, cx - 12, top, 7);
    spr(SP_CART, 3, gx - 12, 16, 7);
    for (y = top - 16, k = 8; y > 8; y -= 16, k += 16)
        spr(SP_CABLE, 1, cx - 4 - (lean ? (int16_t)lean * k / (top - 16) : 0), y < 20 ? 20 : y, 7);
    if (holdon)
        prize(hold.id, hold.g, cx - 8 + jit, top + 6);
    if (fallon)
        prize(fq.id, fq.g, (fx >> 7) - 8, (fg >> 7) - 14 - (fh >> 7));
    if (s != IDLE)
        spr(SP_SHADE, 3, cx - 12, gy - 11, 7);
}
