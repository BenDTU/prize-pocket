#pragma bank 255
// Market movement and the battery save (two checksummed copies, plus the cartridge clock).
//
// Each prize's market_level is the logarithm of price / base price in 8.8 fixed point: 0 is the
// normal price, limited to -282..333 (about a third to 3.7 times).
#include "core.h"
#include <stddef.h>

// Cartridge (MBC3) registers: clock latch, RAM bank / clock register select, and the save RAM
#define RTC_LATCH (*(volatile uint8_t *)0x6000)
#define RTC_SEL (*(volatile uint8_t *)0x4000)
#define SRAM ((volatile uint8_t *)0xA000)

// Headlines for events that move a whole set: up and down for each
static const char *const set_news[6] = {
    "FOODIES GO WILD! Snack prices are up",       "EVERYONE IS FULL. Snack prices are down",
    "CRITTER CRAZE! Animal plush prices are up",  "PLUSH SHELVES OVERFLOW. Critter prices are down",
    "METEOR SHOWER TONIGHT! Space prices are up", "CLOUDY ALL WEEK. Space prices are down"};

static int16_t clamp_level(int16_t v) {
    return v < -282 ? -282 : v > 333 ? 333 : v;
}

// One step of the market, every 8 seconds or so. There is at most one news event at a time: it
// pulls a set, or a single prize, towards event_goal for several ticks. Everything else drifts
// back to normal, pushed around by a trend shared within each set and by noise that grows with
// rarity.
void market_tick(void) BANKED {
    uint8_t i, k, up;
    int16_t g, *x = progress.market_level;
    char *p;
    if (progress.event_kind) {
        if (!--progress.event_ticks) {
            progress.event_kind = 0;
            strcpy(ticker, "The market has settled down.");
            market_has_news = 1;
        }

        // About an 11% chance of news: 55% of it about a set, the rest about one prize,
        // preferably one the player owns
    } else if ((uint8_t)rand() < 28) {
        if ((uint8_t)rand() < 140) {
            do
                i = random_below(3);
            while (!is_set_open(i));
            up = rand() & 1;
            progress.event_kind = 1;
            progress.event_target = i;
            progress.event_goal = up ? 192 : -154;
            progress.event_ticks = 8 + random_below(7);
            strcpy(ticker, set_news[(i << 1) + !up]);
        } else {
            k = 60;
            do {
                i = random_below(30);
            } while (--k && !(progress.own[i] && owned_count(i)));
            if (!k)
                i = random_below(10);
            up = (uint8_t)rand() < 154;
            progress.event_kind = 2;
            progress.event_target = i;
            progress.event_goal = up ? 256 : -179;
            progress.event_ticks = 7 + random_below(7);
            p = append(ticker, up ? "COLLECTORS WANT " : "TOO MANY ");
            p = append(p, prize_name[i]);
            append(p, up ? "! Price is climbing" : "S AROUND. Price is slipping");
        }
        market_has_news = 1;
        if (scene == S_MARKET)
            sfx(FX_NEWS);
    }
    for (i = 0; i < 3; i++)
        progress.set_trend[i] = progress.set_trend[i] - (progress.set_trend[i] >> 3) +
                                ((gauss() * 18) >> 6); // trends are 4.12
    if (++progress.history_head >= HIST)
        progress.history_head = 0;
    if (progress.history_len < HIST)
        progress.history_len++;
    for (i = 0; i < 30; i++, x++) {
        k = i < 10 ? 0 : i < 20 ? 1 : 2;
        g = gauss();
        if (progress.event_kind &&
            (progress.event_kind == 2 ? progress.event_target == i : progress.event_target == k))
            *x = clamp_level(*x + (((progress.event_goal - *x) * 41) >> 8) + ((g * 15) >> 8));
        else
            *x = clamp_level(*x - ((*x * 15) >> 8) + (progress.set_trend[k] >> 4) +
                             ((g * (int16_t)(14 + prize_rar[i] * 3)) >> 8));
        progress.hist[i][progress.history_head] = (uint8_t)((uint16_t)(*x + 282) >> 2);
    }
}

// Start a new save: $60, and enough market history to draw a chart
void fresh(void) BANKED {
    uint8_t i;
    memset(&progress, 0, sizeof(progress));
    progress.magic[0] = 'P';
    progress.magic[1] = 'P';
    progress.magic[2] = 'K';
    progress.magic[3] = '1';
    progress.coins = 60;
    progress.music = progress.sfx = 1;
    for (i = 0; i < 30; i++)
        progress.market_level[i] = gauss() >> 2;
    for (i = 0; i < HIST; i++)
        market_tick();
}

#define SAVE_BODY_SIZE offsetof(Save, hist)

// --- saving ---
// SRAM layout: copy 1 at 0xA000, copy 2 at 0xA400, price history (not checksummed) at 0xA800.
// Writing two copies means a power cut during a save cannot lose both.
static uint16_t checksum(void) {
    uint16_t s = 0x1234, n = SAVE_BODY_SIZE - 2;
    const uint8_t *p = (uint8_t *)&progress;
    while (n--)
        s = (s << 1 | (s >> 15)) + *p++;
    return s;
}

static uint8_t rtc_read(uint8_t r) {
    RTC_SEL = 8 + r;
    return SRAM[0];
}

// Latch the cartridge clock into t (seconds, minutes, hours, days) and make sure it is running
static void read_clock(uint8_t *t) {
    uint8_t i;
    RTC_LATCH = 0;
    RTC_LATCH = 1;
    for (i = 0; i < 4; i++)
        t[i] = rtc_read(i);
    i = rtc_read(4);
    if (i & 0x40) {
        RTC_SEL = 12;
        SRAM[0] = i & ~0x40;
    }
    RTC_SEL = 0;
}

void save(void) BANKED {
    uint8_t c;
    ENABLE_RAM;
    read_clock(progress.rtc);
    progress.sum = checksum();
    for (c = 0; c < 2; c++)
        memcpy((void *)(0xA000 + c * 0x400u), &progress, SAVE_BODY_SIZE);
    memcpy((void *)0xA800, progress.hist, sizeof(progress.hist));
    DISABLE_RAM;
}

// Take the first copy with a valid checksum, or start a new game. Then run the market forward
// for the time the game was off (one tick per 8 seconds, at most 48).
void load(void) BANKED {
    uint8_t c, i, n = 0, t[4];
    ENABLE_RAM;
    RTC_SEL = 0;
    for (c = 0; c < 2; c++) {
        memcpy(&progress, (void *)(0xA000 + c * 0x400u), SAVE_BODY_SIZE);
        if (progress.magic[0] == 'P' && progress.magic[2] == 'K' && progress.magic[3] == '1' &&
            progress.sum == checksum())
            break;
    }
    memcpy(progress.hist, (void *)0xA800, sizeof(progress.hist));
    {
        uint8_t *p = progress.hist[0];
        uint16_t k = sizeof(progress.hist);
        while (k--) {
            if (*p > 154)
                *p = 70;
            p++;
        }
    }
    read_clock(t);
    DISABLE_RAM;
    if (c == 2)
        fresh();
    else { // the market kept moving while the game was off
        if (t[3] != progress.rtc[3] || t[2] != progress.rtc[2])
            n = 48;
        else if (t[0] < 60 && t[1] < 60) {
            int16_t d = ((int16_t)t[1] - progress.rtc[1]) * 60 + (int16_t)t[0] - progress.rtc[0];
            if (d > 0)
                n = d > 384 ? 48 : (uint8_t)((uint16_t)d >> 3);
        }
        for (i = 0; i < n; i++)
            market_tick();
    }
    strcpy(ticker, "Prices move every few seconds. Watch the chart and sell high!");
}
