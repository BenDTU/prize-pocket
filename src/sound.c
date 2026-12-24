// Music and effects on the four hardware channels: pulse 1 plays the lead, pulse 2 the harmony
// (effects borrow it), the wave channel the bass, and noise the drums.
#include "core.h"

// A song is 64 steps of one eighth note. Its tables hold ready-made frequency register values
// (conv.js). `len` is the step length in 1/16ths of a frame.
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
static uint8_t current_song, step, substep, sfx_active, sfx_frame, last;
static uint16_t time_acc, sfx_freq;
static int8_t sfx_slide;
static const uint8_t *sfx_next;

// Power up the sound hardware and load the bass waveform
void snd_init(void) NONBANKED {
    uint8_t i;
    NR52_REG = 0x80;
    NR50_REG = 0x77;
    NR51_REG = 0xFF;
    NR30_REG = 0;
    for (i = 0; i < 16; i++)
        ((volatile uint8_t *)0xFF30)[i] = wave_ram[i];
    current_song = 0;
    sfx_active = 0;
    last = (uint8_t)sys_time;
}

static void silence_music(void) {
    NR12_REG = 0x08;
    NR14_REG = 0x80;
    NR32_REG = 0;
    if (!sfx_active) {
        NR22_REG = 0x08;
        NR24_REG = 0x80;
        NR42_REG = 0x08;
        NR44_REG = 0x80;
    }
}

// Switch songs (0 = silence). Asking for the current song does not restart it.
void song(uint8_t n) NONBANKED {
    if (n != current_song) {
        current_song = n;
        step = 0;
        time_acc = 0;
        substep = 0;
        silence_music();
    }
}

// Start an effect. It is a list of 7-byte rows: frame, kind (0 end, 1 tone, 2 noise), duty or
// noise pitch, envelope, frequency low and high, pitch slide per frame.
void sfx(uint8_t n) NONBANKED {
    if (!progress.sfx)
        return;
    sfx_next = fx_data + fx_at[n];
    sfx_frame = 0;
    sfx_active = 1;
    sfx_slide = 0;
}

// Note k of the current chord's arpeggio; skipped while an effect is using the channel
static void play_arpeggio(uint8_t k) {
    uint16_t f;
    if (sfx_active)
        return;
    f = songs[current_song - 1].arp[(step >> 3) * 3 + k];
    NR21_REG = 0x40;
    NR22_REG = 0x41;
    NR23_REG = (uint8_t)f;
    NR24_REG = 0x80 | f >> 8;
}

// One 60th of a second of effect and music playback
static void sound_frame(void) {
    if (sfx_active) {
        if (sfx_slide) {
            sfx_freq += sfx_slide;
            if (sfx_freq < 2047) {
                NR23_REG = (uint8_t)sfx_freq;
                NR24_REG = sfx_freq >> 8;
            }
        }
        while (*sfx_next == sfx_frame) {
            uint8_t k = sfx_next[1];
            if (!k) {
                sfx_active = 0;
                NR22_REG = 0x08;
                NR24_REG = 0x80;
                break;
            }
            if (k == 1) {
                NR21_REG = sfx_next[2];
                NR22_REG = sfx_next[3];
                NR23_REG = sfx_next[4];
                NR24_REG = 0x80 | sfx_next[5];
                sfx_freq = sfx_next[4] | (uint16_t)sfx_next[5] << 8;
                sfx_slide = (int8_t)sfx_next[6];
            } else {
                NR41_REG = 0;
                NR42_REG = sfx_next[3];
                NR43_REG = sfx_next[2];
                NR44_REG = 0x80;
            }
            sfx_next += 7;
        }
        sfx_frame++;
    }
    if (!current_song)
        return;
    if (!progress.music) {
        if (step | substep) {
            step = substep = 0;
            time_acc = 0;
            silence_music();
        }
        return;
    }
    {
        const Song *s = &songs[current_song - 1];
        uint16_t f;
        uint8_t h;
        if (!substep) {
            substep = 1;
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
            if (h && !sfx_active) {
                NR41_REG = 0;
                NR42_REG = h == 1 ? 0x31 : 0x61;
                NR43_REG = h == 1 ? 0x11 : 0x42;
                NR44_REG = 0x80;
            }
            if (step & 1)
                play_arpeggio(0);
        } else if (substep == 1 && time_acc >= s->len >> 2) {
            substep = 2;
            if (step & 1)
                play_arpeggio(1);
        } else if (substep == 2 && time_acc >= s->len >> 1) {
            substep = 3;
            if (step & 1)
                play_arpeggio(2);
        }
        time_acc += 16;
        if (time_acc >= s->len) {
            time_acc -= s->len;
            substep = 0;
            step = (step + 1) & 63;
        }
    }
}

// Catch up on any frames that passed, so music keeps its tempo if the game runs long
void snd_sync(void) NONBANKED {
    uint8_t n = (uint8_t)sys_time - last;
    last = (uint8_t)sys_time;
    if (n > 6)
        n = 6;
    while (n--)
        sound_frame();
}
