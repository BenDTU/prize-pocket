#pragma bank 255
// The simpler screens: title, how to play, the arcade floor (with the options menu) and the
// ending.
#include "core.h"

// --- title ---
// A random rare or epic prize hangs from the claw
static uint8_t title_prize;

void title_enter(void) BANKED {
    song(1);
    SCREEN(title, TITLE, 32, 18);
    band1_line = 112;
    band2_line = 128;
    title_prize = random_below(12);
    {
        uint8_t i;
        for (i = 0; i < 30; i++)
            if (prize_rar[i] > 1 && !title_prize--)
                break;
        title_prize = i > 29 ? 9 : i;
    }
}

// The two belts of prizes scroll in opposite directions
void title_update(void) BANKED {
    uint8_t b = (uint8_t)(scene_frames / 3);
    next_band1 = b;
    next_band2 = 255 - b;
    if ((scene_frames & 63) == 1)
        print_centred(BG, 11, "PRESS START", BOLD);
    if ((scene_frames & 63) == 45)
        clear_rect(BG, 0, 11, 20, 1);
    if (PRESSED(J_START | J_A)) {
        initrand(((uint16_t)DIV_REG << 8) | (uint8_t)scene_frames);
        sfx(FX_COIN);
        first_visit = !progress.seen_tutorial;
        next_scene = progress.seen_tutorial ? S_HUB : S_HOW;
    }
}

void title_draw(void) BANKED {
    int16_t y = 3 + (sine(scene_frames >> 2) >> 4) / 2;
    draw_sprites(SP_CABLE, 1, 136, y - 16, 7);
    draw_sprites(SP_OPEN, 3, 128, y, 7);
    draw_prize(title_prize, 0, 132, y + 7);
}

// --- how to play ---
// Also the welcome for a new save, when it cannot be skipped with B
static uint8_t how_page;
static const uint8_t how_prizes[4][2] = {{0, 21}, {10, 24}, {9, 29}, {4, 26}};

static void draw_how_page(void) {
    char t[19];
    uint8_t i, k = how_page * 9;
    box(BG, 0, 0, 20, 18);
    for (i = 0; i < 9; i++) {
        bcopy(BANK(as_desc), t, how_text[k + i], 19);
        if (i)
            print_text(BG, 1, 4 + i, t, PLAIN);
        else
            print_centred(BG, 2, t, BOLD);
    }
    {
        char *p = append_number(text_buf, how_page + 1);
        append(p, first_visit ? "/4  A:NEXT" : "/4  A:NEXT B:BACK");
        print_centred(BG, 15, text_buf, DIM);
    }
}

void how_enter(void) BANKED {
    SCREEN(how, HOW, 20, 18);
    how_page = 0;
    draw_how_page();
}

static void leave_how(void) {
    if (first_visit) {
        progress.seen_tutorial = 1;
        save();
    }
    first_visit = 0;
    next_scene = S_HUB;
}

void how_update(void) BANKED {
    if (first_visit ? PRESSED(J_START) : PRESSED(J_B)) {
        sfx(FX_BACK);
        leave_how();
        return;
    }
    if (PRESSED(J_A | J_RIGHT)) {
        if (how_page < 3) {
            how_page++;
            sfx(FX_MOVE);
            draw_how_page();
        } else {
            sfx(FX_OK);
            leave_how();
        }
    }
    if (PRESSED(J_LEFT) && how_page) {
        how_page--;
        sfx(FX_MOVE);
        draw_how_page();
    }
}

void how_draw(void) BANKED {
    uint8_t b = (uint8_t)(sine((uint8_t)scene_frames >> 1 & 31) >> 5);
    draw_prize(how_prizes[how_page][0], 0, 10, 13 - b);
    draw_prize(how_prizes[how_page][1], 0, 134, 13 - b);
}

// --- arcade floor ---
// A 256 pixel wide room with five booths, 48 pixels apart. kid_x is 12.4 fixed point.
static int16_t kid_x = 26 << 4;
static uint8_t booth, walk_frames, facing_left, options_open, option, confirm_erase;
static const char *const booth_names[5] = {"SNACK SHACK", "CRITTER COVE", "COSMIC CLAW",
                                           "PRIZE SHELF", "MARKET"};

// The bottom panel: the booth the player is standing at
static void draw_booth_label(void) {
    char *p;
    uint8_t n;
    clear_rect(WN, 1, 1, 18, 2);
    print_text(WN, 1, 1, booth_names[booth], PLAIN);
    if (booth < 3) {
        if (is_set_open(booth)) {
            p = append(text_buf, "$");
            p = append_number(p, set_cost[booth]);
            p = append(p, " A PLAY  ");
            p = append_number(p, set_found(booth));
            append(p, "/10");
        } else {
            p = append(text_buf, "FIND ");
            p = append_number(p, set_need[booth] - total_found());
            append(p, " MORE");
        }
    } else if (booth == 3) {
        p = append_number(text_buf, total_found());
        append(p, "/30 FOUND");
    } else {
        n = spare_count();
        if (n) {
            p = append_number(text_buf, n);
            append(p, " TO SELL");
        } else
            append(text_buf, "NO SPARES YET");
    }
    print_text(WN, 1, 2, text_buf, DIM);
    money(WN, 1);
}

// Grey out locked cranes and fill the shelf booth according to how many prizes have been found
void hub_enter(void) BANKED {
    uint8_t i, n;
    song(1);
    SCREEN(hub, HUB, 32, 14);
    for (i = 1; i < 3; i++)
        if (!is_set_open(i)) {
            maprect(BANK(as_scr_hub), hub_lock_map, hub_lock_at, 1 + i * 6, 3, 5, 9);
            {
                uint8_t y, x;
                for (y = 3; y < 12; y++)
                    for (x = 1 + i * 6; x < 6 + i * 6; x++)
                        BG_ATTR[(uint16_t)y * 32 + x] = (BG_ATTR[(uint16_t)y * 32 + x] & 0xF8) | i;
            }
            bcopy(BANK(as_scr_hub), bg_colours_full + i * 8, hub_grey, 8);
        }
    n = total_found();
    n = n > 19 ? 3 : n > 9 ? 2 : n ? 1 : 0;
    maprect(BANK(as_scr_hub), hub_shelf_map + n * 45, 0, 19, 3, 5, 9);
    next_window_y = 112;
    box(WN, 0, 0, 20, 4);
    options_open = 0;
    walk_frames = 0;
    booth = 255;
    hub_just_entered = 1;
}

// --- options ---
static void draw_options(void) {
    static const char *const t[5] = {"HOW TO PLAY", "MUSIC   ", "SOUND   ", "ERASE SAVE", "BACK"};
    uint8_t i;
    char *p;
    clear_rect(WN, 1, 3, 18, 8);
    for (i = 0; i < 5; i++) {
        p = append(text_buf, i == option ? ">" : " ");
        p = append(p, i == 3 && confirm_erase ? "ERASE ALL? A:YES" : t[i]);
        if (i == 1)
            append(p, progress.music ? "ON" : "OFF");
        if (i == 2)
            append(p, progress.sfx ? "ON" : "OFF");
        print_text(WN, 1, 3 + i, text_buf, i == option ? PLAIN : DIM);
    }
    p = append(text_buf, "PLAYS ");
    p = append_number(p, progress.plays);
    p = append(p, " WINS ");
    append_number(p, progress.wins);
    text_buf[18] = 0;
    print_text(WN, 1, 9, text_buf, DIM);
    p = append(text_buf, "EARNED $");
    append_number(p, progress.earned);
    print_text(WN, 1, 10, text_buf, DIM);
}

static void update_options(void) {
    if (PRESSED_OR_REPEATED(J_DOWN)) {
        option = option == 4 ? 0 : option + 1;
        confirm_erase = 0;
        sfx(FX_MOVE);
        draw_options();
    }
    if (PRESSED_OR_REPEATED(J_UP)) {
        option = option ? option - 1 : 4;
        confirm_erase = 0;
        sfx(FX_MOVE);
        draw_options();
    }
    if (PRESSED(J_B | J_START) || (PRESSED(J_A) && option == 4)) {
        sfx(FX_BACK);
        options_open = confirm_erase = 0;
        clear_rect(WN, 0, 0, 20, 13);
        box(WN, 0, 0, 20, 4);
        next_window_y = 112;
        draw_booth_label();
        return;
    }
    if (PRESSED(J_A)) {
        if (option == 0) {
            sfx(FX_OK);
            first_visit = 0;
            next_scene = S_HOW;
            return;
        }
        if (option == 1) {
            progress.music ^= 1;
            save();
        }
        if (option == 2) {
            progress.sfx ^= 1;
            save();
        }
        if (option == 3) {
            if (confirm_erase) {
                uint8_t m = progress.music, f = progress.sfx;
                fresh();
                progress.music = m;
                progress.sfx = f;
                shown_coins = progress.coins;
                save();
                sfx(FX_SLIP);
                kid_x = 26 << 4;
                next_scene = S_TITLE;
                return;
            }
            confirm_erase = 1;
        }
        sfx(FX_OK);
        draw_options();
    }
}

// Walk, scroll the room to follow, and enter booths or open the options
void hub_update(void) BANKED {
    uint8_t s;
    int16_t c;
    if (options_open) {
        update_options();
        return;
    }
    if (held & (J_LEFT | J_RIGHT)) {
        walk_frames++;
        if (held & J_LEFT) {
            facing_left = 1;
            kid_x -= 27;
            if (kid_x < 64)
                kid_x = 64;
        } else {
            facing_left = 0;
            kid_x += 27;
            if (kid_x > 224 << 4)
                kid_x = 224 << 4;
        }
    } else
        walk_frames = 0;
    c = (kid_x >> 4) - 72;
    next_scroll_x = c < 0 ? 0 : c > 88 ? 88 : (uint8_t)c;
    s = (uint8_t)((kid_x >> 4) + 2) / 48;
    if (s > 4)
        s = 4;
    if (s != booth) {
        booth = s;
        draw_booth_label();
        if (!hub_just_entered)
            sfx(FX_MOVE);
        hub_just_entered = 0;
    }
    if (shown_coins != progress.coins)
        money(WN, 1);
    if (PRESSED(J_A | J_UP)) {
        if (booth < 3) {
            if (is_set_open(booth)) {
                sfx(FX_OK);
                sel_machine = booth;
                next_scene = S_CRANE;
            } else
                sfx(FX_NO);
        } else {
            sfx(FX_OK);
            next_scene = booth == 3 ? S_SHELF : S_MARKET;
        }
    }
    if (PRESSED(J_START | J_SELECT)) {
        sfx(FX_OK);
        options_open = 1;
        option = 0;
        confirm_erase = 0;
        box(WN, 0, 0, 20, 13);
        print_centred(WN, 1, "OPTIONS", BOLD);
        draw_options();
        next_window_y = 40;
    }
}

void hub_draw(void) BANKED {
    int16_t x = (kid_x >> 4) - next_scroll_x;
    if (options_open)
        return;
    draw_sprites(walk_frames ? (walk_frames & 8 ? SP_WALKA : SP_WALKB) : SP_KID, 2, x, 93,
                 walk_frames && facing_left ? 0x20 : 0);
    if (booth < 5)
        draw_sprites(SP_DOWN, 1, (int16_t)booth * 48 + 25 - next_scroll_x,
                     17 + (sine((uint8_t)scene_frames >> 1 & 31) >> 5), 1);
}

// --- all thirty found ---
void end_enter(void) BANKED {
    char *p;
    song(1);
    progress.done = 1;
    save();
    SCREEN(end, END, 20, 18);
    print_centred(BG, 2, "ALL 30 FOUND!", BOLD);
    print_centred(BG, 4, "The shelf is full.", PLAIN);
    p = append_number(text_buf, progress.plays);
    p = append(p, " PLAYS ");
    p = append_number(p, progress.wins);
    append(p, " WINS");
    print_centred(BG, 14, text_buf, PLAIN);
    p = append(text_buf, "$");
    p = append_number(p, progress.earned);
    append(p, " EARNED");
    print_centred(BG, 15, text_buf, PLAIN);
    print_centred(BG, 17, "A:KEEP PLAYING", PLAIN);
}

void end_update(void) BANKED {
    if (scene_frames > 60 && PRESSED(J_A | J_START))
        next_scene = S_HUB;
}

// Three rows of prizes parading in alternating directions
void end_draw(void) BANKED {
    uint8_t r, i, b = (uint8_t)(scene_frames / 192) << 2, h = (uint8_t)((scene_frames >> 1) % 192);
    for (r = 0; r < 3; r++)
        for (i = 0; i < 4; i++) {
            uint16_t x = (r & 1 ? 192 - h : h) + i * 48;
            while (x >= 192)
                x -= 192;
            draw_prize((uint8_t)((uint16_t)b + r * 10 + i * 3) % 30, 0, (int16_t)x - 16,
                       44 + r * 22 - (sine(((uint8_t)(scene_frames >> 1) + (i << 3)) & 31) >> 4));
        }
}
