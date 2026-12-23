// Four real channels: lead, harmony (shared with effects), wave bass, noise.
#include "core.h"
typedef struct {
    const uint16_t *lead, *arp, *bass;
    const uint8_t *hat;
    uint8_t duty;
    uint16_t len;
} Song;
static const Song songs[3] = {
    {sng_hub_lead, sng_hub_arp, sng_hub_bass, sng_hub_hat, SNG_HUB_DUTY, SNG_HUB_LEN},
    {sng_crane_lead, sng_crane_arp, sng_crane_bass, sng_crane_hat, SNG_CRANE_DUTY, SNG_CRANE_LEN},
    {sng_market_lead, sng_market_arp, sng_market_bass, sng_market_hat, SNG_MARKET_DUTY,
     SNG_MARKET_LEN}};
static uint8_t cur, step, sub, fx_on, fxt, last;
static uint16_t acc, freg;
static int8_t slide;
static const uint8_t *fxp;
void snd_init(void) NONBANKED {
    uint8_t i;
    NR52_REG = 0x80;
    NR50_REG = 0x77;
    NR51_REG = 0xFF;
    NR30_REG = 0;
    for (i = 0; i < 16; i++)
        ((volatile uint8_t *)0xFF30)[i] = wave_ram[i];
    cur = 0;
    fx_on = 0;
    last = (uint8_t)sys_time;
}
static void quiet(void) {
    NR12_REG = 0x08;
    NR14_REG = 0x80;
    NR32_REG = 0;
    if (!fx_on) {
        NR22_REG = 0x08;
        NR24_REG = 0x80;
        NR42_REG = 0x08;
        NR44_REG = 0x80;
    }
}
void song(uint8_t n) NONBANKED {
    if (n != cur) {
        cur = n;
        step = 0;
        acc = 0;
        sub = 0;
        quiet();
    }
}
void sfx(uint8_t n) NONBANKED {
    if (!st.sfx)
        return;
    fxp = fx_data + fx_at[n];
    fxt = 0;
    fx_on = 1;
    slide = 0;
}
static void arp(uint8_t k) {
    uint16_t f;
    if (fx_on)
        return;
    f = songs[cur - 1].arp[(step >> 3) * 3 + k];
    NR21_REG = 0x40;
    NR22_REG = 0x41;
    NR23_REG = (uint8_t)f;
    NR24_REG = 0x80 | f >> 8;
}
static void tick(void) {
    if (fx_on) {
        if (slide) {
            freg += slide;
            if (freg < 2047) {
                NR23_REG = (uint8_t)freg;
                NR24_REG = freg >> 8;
            }
        }
        while (*fxp == fxt) {
            uint8_t k = fxp[1];
            if (!k) {
                fx_on = 0;
                NR22_REG = 0x08;
                NR24_REG = 0x80;
                break;
            }
            if (k == 1) {
                NR21_REG = fxp[2];
                NR22_REG = fxp[3];
                NR23_REG = fxp[4];
                NR24_REG = 0x80 | fxp[5];
                freg = fxp[4] | (uint16_t)fxp[5] << 8;
                slide = (int8_t)fxp[6];
            } else {
                NR41_REG = 0;
                NR42_REG = fxp[3];
                NR43_REG = fxp[2];
                NR44_REG = 0x80;
            }
            fxp += 7;
        }
        fxt++;
    }
    if (!cur)
        return;
    if (!st.music) {
        if (step | sub) {
            step = sub = 0;
            acc = 0;
            quiet();
        }
        return;
    }
    {
        const Song *s = &songs[cur - 1];
        uint16_t f;
        uint8_t h;
        if (!sub) {
            sub = 1;
            f = s->lead[step];
            if (f > 1) {
                NR10_REG = 0;
                NR11_REG = s->duty;
                NR12_REG = 0x93;
                NR13_REG = (uint8_t)f;
                NR14_REG = 0x80 | f >> 8;
            } else if (!f) {
                NR12_REG = 0x08;
                NR14_REG = 0x80;
            }
            f = s->bass[step];
            if (f) {
                NR30_REG = 0x80;
                NR32_REG = 0x20;
                NR33_REG = (uint8_t)f;
                NR34_REG = 0x80 | f >> 8;
            } else
                NR32_REG = 0;
            h = s->hat[step & 7];
            if (h && !fx_on) {
                NR41_REG = 0;
                NR42_REG = h == 1 ? 0x31 : 0x61;
                NR43_REG = h == 1 ? 0x11 : 0x42;
                NR44_REG = 0x80;
            }
            if (step & 1)
                arp(0);
        } else if (sub == 1 && acc >= s->len >> 2) {
            sub = 2;
            if (step & 1)
                arp(1);
        } else if (sub == 2 && acc >= s->len >> 1) {
            sub = 3;
            if (step & 1)
                arp(2);
        }
        acc += 16;
        if (acc >= s->len) {
            acc -= s->len;
            sub = 0;
            step = (step + 1) & 63;
        }
    }
}
void snd_sync(void) NONBANKED {
    uint8_t n = (uint8_t)sys_time - last;
    last = (uint8_t)sys_time;
    if (n > 6)
        n = 6;
    while (n--)
        tick();
}
