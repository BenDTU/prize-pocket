#pragma bank 255
// Winning and collecting: the prize reveal and the shelf.
#include "core.h"
static uint8_t reveal_palette, completes_collection;
static uint16_t ray_colours[3];
static const char *const stars[4] = {"*", "**", "***", "****"};
static const char *const rarity_names[4] = {"* COMMON", "** UNCOMMON", "*** RARE", "**** EPIC"};

static void load_description(uint8_t i, char *t) {
    bcopy(BANK(as_desc), t, prize_desc[i], 19);
}

// --- prize reveal ---
// Add the prize to the collection and pay any bonus: the machine's price for a new prize, and
// ten times that for completing its set.
void get_enter(void) BANKED {
    uint8_t id = won_id, g = won_gold, shelf_set = id / 10, nu = !owned_count(id),
            n0 = total_found(), full = set_found(shelf_set) == 10, i, done, op = 0;
    uint16_t bonus;
    char d[19], *p;
    SCREEN(win, WIN, 20, 11);
    reveal_palette = g ? 6 : prize_pal[id];
    if (g) {
        if (progress.gold[id] < 99)
            progress.gold[id]++;
    } else if (progress.own[id] < 99)
        progress.own[id]++;
    progress.wins++;
    bonus = nu ? set_cost[shelf_set] : 0;
    done = !full && set_found(shelf_set) == 10;
    if (done)
        bonus += set_cost[shelf_set] * 10;
    addcoins(bonus);
    for (i = 1; i < 3; i++)
        if (n0 < set_need[i] && total_found() >= set_need[i])
            op = i;
    save();
    completes_collection = total_found() == 30 && !progress.done;
    song(0);
    sfx(prize_rar[id] > 1 || g || done ? FX_EPIC : FX_WIN);
    for (i = 0; i < 3; i++) {
        const uint8_t *r = ray_pal + reveal_palette * 6 + i * 2;
        ray_colours[i] = r[0] | (uint16_t)r[1] << 8;
        setcol(i, ray_colours[i]);
    }
    setcol(3, 0x77FF);
    for (i = 0; i < 16; i++) {
        static const uint8_t ord[16] = {0, 4, 1, 5, 2, 6, 3, 7, 8, 12, 9, 13, 10, 14, 11, 15};
        bcopy(BANK(as_big), TILE_STAGING + (uint16_t)i * 16,
              prize_big + (uint16_t)id * 256 + (uint16_t)ord[i] * 16, 16);
    }
    vstage(OBJ_TILE_ADDR(SP_BIG), 0, 16);
    box(BG, 0, 10, 20, 8);
    p = append(text_buf, g ? "GOLD " : "");
    append(p, prize_name[id]);
    print_centred(BG, 11, text_buf, BOLD);
    print_centred(BG, 12, stars[prize_rar[id]], PLAIN);
    load_description(id << 1, d);
    print_centred(BG, 13, d, DIM);
    load_description((id << 1) + 1, d);
    print_centred(BG, 14, d, DIM);
    if (done || nu) {
        p = append(text_buf, done ? "SET DONE! +$" : "NEW PRIZE! +$");
        append_number(p, bonus);
    } else {
        p = append(text_buf, "YOU HAVE ");
        append_number(p, owned_count(id));
    }
    print_centred(BG, 15, text_buf, PLAIN);
    if (op) {
        p = append(text_buf, set_name[op]);
        append(p, " OPEN!");
    } else if (nu)
        append(text_buf, won_by_bounce ? "LUCKY DROP!" : "ON YOUR SHELF");
    else if ((g ? progress.gold : progress.own)[id] > 1) {
        p = append(text_buf, "SELLS FOR $");
        append_number(p, price(id, g));
    } else
        append(text_buf, "KEEP IT!");
    text_buf[18] = 0;
    print_centred(BG, 16, text_buf, DIM);
}

// Rotate the colours of the background rays
void get_update(void) BANKED {
    if (!((uint8_t)scene_frames & 7)) {
        uint8_t i, k = (uint8_t)((scene_frames >> 3) % 3);
        for (i = 0; i < 3; i++) {
            setcol(i, ray_colours[k]);
            if (++k == 3)
                k = 0;
        }
    }
    if (scene_frames > 40 && PRESSED(J_A | J_B | J_START)) {
        sfx(FX_OK);
        next_scene = completes_collection ? S_END : S_CRANE;
    }
}

// The prize drops in with a bounce, then sparkles circle it
void get_draw(void) BANKED {
    uint8_t i, y = 32;
    if (scene_frames < 30)
        y -= (uint8_t)((uint16_t)(sine(((uint8_t)scene_frames * 2 / 3 + 16) & 31)) *
                           (30 - (uint8_t)scene_frames) >>
                       6);
    for (i = 0; i < 2; i++)
        draw_sprites(SP_BIG + (i << 3), 4, 64, y + (i << 4), reveal_palette);
    for (i = 0; i < 6; i++) {
        uint8_t a = (uint8_t)(i * 11 + (scene_frames >> 2));
        int16_t r = 34 + (sine((uint8_t)(scene_frames >> 1) + i * 20) >> 4);
        draw_sprites(SP_SPARK, 1, 76 + ((sine(a + 16) * r) >> 6), 44 + ((sine(a) * r) >> 6), 6);
    }
}

// --- shelf ---
// One set of ten per page; `cursor` is the position on it (two rows of five)
static uint8_t shelf_set, cursor;

// Recolour every visible pixel of n tiles to colour c, for prizes not yet found
static void make_silhouette(uint8_t *p, uint8_t n, uint8_t c) {
    n <<= 3;
    while (n--) {
        uint8_t v = p[0] | p[1];
        *p++ = c & 1 ? v : 0;
        *p++ = c & 2 ? v : 0;
    }
}

// Details of the prize under the cursor
static void draw_info(void) {
    uint8_t id = shelf_set * 10 + cursor, n = owned_count(id), i,
            at = n ? (progress.gold[id] ? 6 : prize_pal[id]) : 7;
    char *p, d[19];
    bcopy(BANK(as_big), TILE_STAGING, prize_big + (uint16_t)id * 256, 256);
    if (!n)
        make_silhouette(TILE_STAGING, 16, 1);
    vstage(BG_TILE_ADDR(56), 0, 16);
    box(BG, 0, 10, 20, 8);
    for (i = 0; i < 16; i++)
        put_tile(BG, 1 + (i & 3), 11 + (i >> 2), 56 + i, at);
    print_text(BG, 6, 11, n ? prize_name[id] : "???", BOLD);
    print_text(BG, 6, 12, rarity_names[prize_rar[id]], PLAIN);
    if (n) {
        p = append(text_buf, "OWN ");
        p = append_number(p, progress.own[id]);
        if (progress.gold[id]) {
            p = append(p, " GOLD ");
            append_number(p, progress.gold[id]);
        }
        print_text(BG, 6, 13, text_buf, DIM);
        p = append(text_buf, "WORTH $");
        append_number(p, price(id, 0));
        print_text(BG, 6, 14, text_buf, DIM);
        load_description(id << 1, d);
        print_text(BG, 1, 15, d, PLAIN);
        load_description((id << 1) + 1, d);
        print_text(BG, 1, 16, d, PLAIN);
    } else
        print_text(BG, 1, 15, "Still in the crane", PLAIN);
}

// The set's name and progress, and its ten prizes
static void draw_shelf_page(void) {
    uint8_t i, j, n = set_found(shelf_set), id = shelf_set * 10;
    char *p;
    clear_rect(BG, 0, 0, 20, 2);
    put_tile(BG, 1, 0, '<' - 32, TEXT_ATTR);
    put_tile(BG, 18, 0, '>' - 32, TEXT_ATTR);
    print_centred(BG, 0, set_name[shelf_set], BOLD);
    if (n || is_set_open(shelf_set)) {
        p = append_number(text_buf, n);
        append(p, n == 10 ? "/10 COMPLETE!" : "/10 FOUND");
    } else
        append(text_buf, "NOT OPEN YET");
    print_centred(BG, 1, text_buf, PLAIN);
    bcopy(BANK(as_prize), TILE_STAGING, prize_bg + (uint16_t)id * 64, 640);
    for (i = 0; i < 10; i++)
        if (!owned_count(id + i))
            make_silhouette(TILE_STAGING + (uint16_t)i * 64, 4, 2);
    vstage(BG_TILE_ADDR(16), 0, 40);
    for (i = 0; i < 10; i++) {
        uint8_t q = id + i, at = owned_count(q) ? (progress.gold[q] ? 6 : prize_pal[q]) : 7;
        for (j = 0; j < 4; j++)
            put_tile(BG, 1 + (i % 5) * 4 + (j & 1), (i > 4 ? 7 : 3) + (j >> 1), 16 + i * 4 + j, at);
    }
    draw_info();
}

void shelf_enter(void) BANKED {
    song(1);
    SCREEN(shelf, SHELF, 20, 10);
    draw_shelf_page();
}

void shelf_update(void) BANKED {
    int8_t d = 0;
    if (PRESSED(J_B | J_START)) {
        sfx(FX_BACK);
        next_scene = S_HUB;
        return;
    }
    if (PRESSED_OR_REPEATED(J_RIGHT))
        d = 1;
    if (PRESSED_OR_REPEATED(J_LEFT))
        d = -1;
    if (d) {
        uint8_t r = cursor > 4 ? 5 : 0;
        int8_t c = (int8_t)(cursor - r) + d;
        if (c < 0) {
            shelf_set = shelf_set ? shelf_set - 1 : 2;
            cursor = r + 4;
            sfx(FX_OK);
            draw_shelf_page();
        } else if (c > 4) {
            shelf_set = shelf_set == 2 ? 0 : shelf_set + 1;
            cursor = r;
            sfx(FX_OK);
            draw_shelf_page();
        } else {
            cursor = r + c;
            sfx(FX_MOVE);
            draw_info();
        }
    }
    if (PRESSED(J_UP | J_DOWN)) {
        cursor = cursor > 4 ? cursor - 5 : cursor + 5;
        sfx(FX_MOVE);
        draw_info();
    }
}

void shelf_draw(void) BANKED {
    uint8_t b = (uint8_t)scene_frames >> 4 & 1, w = 14 + b + b;
    int16_t x = (cursor % 5) * 32 + 5 - b, y = (cursor > 4 ? 52 : 20) - b;
    draw_sprites(SP_CORNER, 1, x, y, 6);
    draw_sprites(SP_CORNER, 1, x + w, y, 0x26);
    draw_sprites(SP_UNDER, 1, x, y + w - 8, 6);
    draw_sprites(SP_UNDER, 1, x + w, y + w - 8, 0x26);
}
