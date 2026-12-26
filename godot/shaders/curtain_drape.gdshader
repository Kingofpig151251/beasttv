shader_type canvas_item;

uniform vec4 velvet_dark : source_color = vec4(0.28, 0.04, 0.08, 1.0);
uniform vec4 velvet_mid : source_color = vec4(0.56, 0.08, 0.14, 1.0);
uniform vec4 velvet_highlight : source_color = vec4(0.76, 0.16, 0.22, 1.0);
uniform vec4 gold_dark : source_color = vec4(0.68, 0.48, 0.12, 1.0);
uniform vec4 gold_bright : source_color = vec4(1.0, 0.87, 0.42, 1.0);
uniform float fold_count : hint_range(4.0, 16.0) = 9.0;
uniform float is_right_panel : hint_range(0.0, 1.0) = 0.0;
uniform float trim_width : hint_range(0.01, 0.08) = 0.036;
uniform float sway_phase : hint_range(0.0, 6.28318) = 0.0;

void fragment() {
	vec2 uv = UV;
	// Distance from the inner meeting seam (right edge for left curtain, left edge for right curtain)
	float seam_dist = mix(1.0 - uv.x, uv.x, is_right_panel);

	// Soft vertical velvet pleats with gentle fabric drape curve toward the bottom
	float drape_shift = sin(uv.y * 2.4 + sway_phase) * 0.018 * uv.y;
	float wave = sin((uv.x + drape_shift) * fold_count * 6.2831853);
	float fold = 0.5 + 0.5 * wave;
	float ridge = pow(fold, 2.2);

	// Overhead theater spotlight sheen (brighter upper-center, deeper at bottom hem)
	float top_glow = smoothstep(1.15, 0.05, uv.y) * 0.35;
	float bottom_shade = smoothstep(0.55, 1.0, uv.y) * 0.30;

	vec3 col = mix(velvet_dark.rgb, velvet_mid.rgb, fold);
	col = mix(col, velvet_highlight.rgb, ridge * (0.42 + top_glow));
	col *= (1.0 - bottom_shade);

	// Subtle dark hem shadow near the gold inner border
	float inner_shadow = smoothstep(trim_width + 0.045, trim_width, seam_dist);
	col *= (1.0 - inner_shadow * 0.38);

	// Gleaming gold braided trim along the meeting edge
	float in_trim = 1.0 - smoothstep(trim_width - 0.004, trim_width + 0.002, seam_dist);
	float braid = 0.5 + 0.5 * sin(uv.y * 110.0 + seam_dist * 45.0);
	float gold_sheen = 0.5 + 0.5 * sin(uv.y * 5.0 + sway_phase);
	vec3 gold_col = mix(gold_dark.rgb, gold_bright.rgb, clamp(0.45 + braid * 0.35 + gold_sheen * 0.25, 0.0, 1.0));
	// Thin bright gold highlight line on the outer side of the trim
	float pipe_line = smoothstep(0.006, 0.0, abs(seam_dist - trim_width));
	col = mix(col, gold_col, clamp(in_trim + pipe_line * 0.85, 0.0, 1.0));

	// Slight dark bevel right at the seam edge for crisp separation
	float seam_bevel = smoothstep(0.005, 0.0, seam_dist);
	col *= (1.0 - seam_bevel * 0.35);

	COLOR = vec4(col, 1.0);
}
