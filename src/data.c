#pragma bank 255
// Market movement and the battery save (two checksummed copies, plus the cartridge clock).
#include "core.h"
#include <stddef.h>
#define RTC_LATCH (*(volatile uint8_t *)0x6000)
#define RTC_SEL (*(volatile uint8_t *)0x4000)
#define SRAM ((volatile uint8_t *)0xA000)
static const char *const news[6] = {
    "FOODIES GO WILD! Snack prices are up",       "EVERYONE IS FULL. Snack prices are down",
    "CRITTER CRAZE! Animal plush prices are up",  "PLUSH SHELVES OVERFLOW. Critter prices are down",
    "METEOR SHOWER TONIGHT! Space prices are up", "CLOUDY ALL WEEK. Space prices are down"};
static int16_t clampx(int16_t v) {
    return v < -282 ? -282 : v > 333 ? 333 : v;
}
void mk_tick(void) BANKED {
    uint8_t i, k, up;
    int16_t g, *x = st.x;
    char *p;
    if (st.ek) {
        if (!--st.en) {
            st.ek = 0;
            strcpy(ticker, "The market has settled down.");
            tick_msg = 1;
        }
    } else if ((uint8_t)rand() < 28) {
        if ((uint8_t)rand() < 140) {
            do
                i = rn(3);
            while (!is_open(i));
            up = rand() & 1;
            st.ek = 1;
            st.ei = i;
            st.ev = up ? 192 : -154;
            st.en = 8 + rn(7);
            strcpy(ticker, news[(i << 1) + !up]);
        } else {
            k = 60;
            do {
                i = rn(30);
            } while (--k && !(st.own[i] && has(i)));
            if (!k)
                i = rn(10);
            up = (uint8_t)rand() < 154;
            st.ek = 2;
            st.ei = i;
            st.ev = up ? 256 : -179;
            st.en = 7 + rn(7);
            p = cat(ticker, up ? "COLLECTORS WANT " : "TOO MANY ");
            p = cat(p, prize_name[i]);
            cat(p, up ? "! Price is climbing" : "S AROUND. Price is slipping");
        }
        tick_msg = 1;
        if (scene == S_MARKET)
            sfx(FX_NEWS);
    }
    for (i = 0; i < 3; i++)
        st.tr[i] = st.tr[i] - (st.tr[i] >> 3) + ((gauss() * 18) >> 6); // trends are 4.12
    if (++st.hp >= HIST)
        st.hp = 0;
    if (st.hn < HIST)
        st.hn++;
    for (i = 0; i < 30; i++, x++) {
        k = i < 10 ? 0 : i < 20 ? 1 : 2;
        g = gauss();
        if (st.ek && (st.ek == 2 ? st.ei == i : st.ei == k))
            *x = clampx(*x + (((st.ev - *x) * 41) >> 8) + ((g * 15) >> 8));
        else
            *x = clampx(*x - ((*x * 15) >> 8) + (st.tr[k] >> 4) +
                        ((g * (int16_t)(14 + prize_rar[i] * 3)) >> 8));
        st.hist[i][st.hp] = (uint8_t)((uint16_t)(*x + 282) >> 2);
    }
}
void fresh(void) BANKED {
    uint8_t i;
    memset(&st, 0, sizeof(st));
    st.magic[0] = 'P';
    st.magic[1] = 'P';
    st.magic[2] = 'K';
    st.magic[3] = '1';
    st.coins = 60;
    st.music = st.sfx = 1;
    for (i = 0; i < 30; i++)
        st.x[i] = gauss() >> 2;
    for (i = 0; i < HIST; i++)
        mk_tick();
}

#define CORE offsetof(Save, hist)
static uint16_t sum(void) {
    uint16_t s = 0x1234, n = CORE - 2;
    const uint8_t *p = (uint8_t *)&st;
    while (n--)
        s = (s << 1 | (s >> 15)) + *p++;
    return s;
}
static uint8_t rtc(uint8_t r) {
    RTC_SEL = 8 + r;
    return SRAM[0];
}
static void clock_(uint8_t *t) {
    uint8_t i;
    RTC_LATCH = 0;
    RTC_LATCH = 1;
    for (i = 0; i < 4; i++)
        t[i] = rtc(i);
    i = rtc(4);
    if (i & 0x40) {
        RTC_SEL = 12;
        SRAM[0] = i & ~0x40;
    }
    RTC_SEL = 0;
}
void save(void) BANKED {
    uint8_t c;
    ENABLE_RAM;
    clock_(st.rtc);
    st.sum = sum();
    for (c = 0; c < 2; c++)
        memcpy((void *)(0xA000 + c * 0x400u), &st, CORE);
    memcpy((void *)0xA800, st.hist, sizeof(st.hist));
    DISABLE_RAM;
}
void load(void) BANKED {
    uint8_t c, i, n = 0, t[4];
    ENABLE_RAM;
    RTC_SEL = 0;
    for (c = 0; c < 2; c++) {
        memcpy(&st, (void *)(0xA000 + c * 0x400u), CORE);
        if (st.magic[0] == 'P' && st.magic[2] == 'K' && st.magic[3] == '1' && st.sum == sum())
            break;
    }
    memcpy(st.hist, (void *)0xA800, sizeof(st.hist));
    {
        uint8_t *p = st.hist[0];
        uint16_t k = sizeof(st.hist);
        while (k--) {
            if (*p > 154)
                *p = 70;
            p++;
        }
    }
    clock_(t);
    DISABLE_RAM;
    if (c == 2)
        fresh();
    else { // the market kept moving while the game was off
        if (t[3] != st.rtc[3] || t[2] != st.rtc[2])
            n = 48;
        else if (t[0] < 60 && t[1] < 60) {
            int16_t d = ((int16_t)t[1] - st.rtc[1]) * 60 + (int16_t)t[0] - st.rtc[0];
            if (d > 0)
                n = d > 384 ? 48 : (uint8_t)((uint16_t)d >> 3);
        }
        for (i = 0; i < n; i++)
            mk_tick();
    }
    strcpy(ticker, "Prices move every few seconds. Watch the chart and sell high!");
}
