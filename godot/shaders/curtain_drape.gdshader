shader_type canvas_item;

// 手繪皇室鈷藍絲絨幕布貼圖（與 studio-bg-royal.jpg 同風格，右緣為金穗鑲邊）
uniform sampler2D curtain_tex : source_color, filter_linear_mipmap, repeat_disable;
uniform float has_texture = 1.0;

uniform vec4 fallback_velvet : source_color = vec4(0.075, 0.204, 0.510, 1.0);
uniform float sway_time : hint_range(0.0, 100.0) = 0.0;
uniform float backdrop_alpha : hint_range(0.0, 0.6) = 0.0;

// 10 節 1D 物理鏈（0 = 頂部掛環, 9 = 底部下擺），代表左幕內緣 X 位置（0.0 = 全開, 0.506 = 合攏）
uniform float edge_profile[10];

float sample_edge(float y) {
	float fy = clamp(y, 0.0, 1.0) * 9.0;
	int i0 = int(floor(fy));
	int i1 = min(i0 + 1, 9);
	float t = fract(fy);
	float st = t * t * (3.0 - 2.0 * t);
	return mix(edge_profile[i0], edge_profile[i1], st);
}

vec3 shade_panel(float fabric_u, float uv_y, float edge_x, float slope, float side_sign) {
	// 拉動時布料因慣性微微斜向滯後；兩端鎖定避免外邊或中縫金邊裁切
	float arch = sin(fabric_u * 3.14159265);
	float u_bend = clamp(fabric_u + slope * 0.032 * arch * (0.25 + 0.75 * uv_y), 0.0, 1.0);
	float v_wave = clamp(uv_y + sin(fabric_u * 12.5 + sway_time * 2.1) * 0.004 * abs(slope) * arch, 0.0, 1.0);

	vec3 col = fallback_velvet.rgb;
	if (has_texture > 0.5) {
		col = texture(curtain_tex, vec2(u_bend, v_wave)).rgb;
	}

	// 聚攏擠壓（bunch > 1.0）時微幅加深摺谷對比，保留手繪高光通透感
	float bunch = clamp(0.50 / max(edge_x, 0.10), 1.0, 1.85);
	float luma = dot(col, vec3(0.299, 0.587, 0.114));
	float fold_contrast = mix(1.0, 0.86 + 0.22 * smoothstep(0.12, 0.62, luma), (bunch - 1.0) * 0.55);
	col *= fold_contrast;

	// 幕布掃動時隨物理斜率掠過絲絨柔光
	float sheen = clamp(slope * side_sign * 0.15, -0.06, 0.10) * smoothstep(0.16, 0.72, luma);
	col += vec3(0.18, 0.36, 0.78) * sheen;

	// 中縫極細暗邊，合攏時左右兩幅幕布接縫立體俐落
	float seam_dist = max(0.0, 1.0 - fabric_u) * max(edge_x, 0.001);
	float seam_bevel = smoothstep(0.004, 0.0, seam_dist);
	col *= (1.0 - seam_bevel * 0.32);

	return col;
}

void fragment() {
	vec2 uv = UV;
	float edge_x = sample_edge(uv.y);
	float edge_up = sample_edge(uv.y - 0.03);
	float edge_dn = sample_edge(uv.y + 0.03);
	float slope = (edge_dn - edge_up) / 0.06;

	// 右幕加入極微幅自然不對稱，令左右兩幅布料更有真實手感
	float asym = sin(uv.y * 5.2 + sway_time * 1.6) * 0.003 * clamp(edge_x * 2.0, 0.0, 1.0);
	float left_edge = edge_x;
	float right_edge = 1.0 - (edge_x + asym);

	float aa = 0.0022;
	float left_mask = 1.0 - smoothstep(left_edge - aa, left_edge + aa, uv.x);
	float right_mask = smoothstep(right_edge - aa, right_edge + aa, uv.x);

	// 投射落背後舞台場景嘅邊緣軟陰影
	float left_shadow = (1.0 - left_mask) * smoothstep(left_edge + 0.055, left_edge, uv.x) * step(0.005, left_edge);
	float right_shadow = (1.0 - right_mask) * smoothstep(right_edge - 0.055, right_edge, uv.x) * step(0.005, 1.0 - right_edge);
	float cast_shadow = clamp(max(left_shadow, right_shadow) * 0.40, 0.0, 0.40);

	vec4 out_col = vec4(0.015, 0.035, 0.11, clamp(backdrop_alpha + cast_shadow, 0.0, 0.80));

	if (left_mask > 0.001) {
		float fabric_u = clamp(uv.x / max(left_edge, 0.001), 0.0, 1.0);
		vec3 lc = shade_panel(fabric_u, uv.y, left_edge, slope, 1.0);
		out_col = mix(out_col, vec4(lc, 1.0), left_mask);
	}
	if (right_mask > 0.001) {
		float r_width = max(1.0 - right_edge, 0.001);
		float fabric_u = clamp((1.0 - uv.x) / r_width, 0.0, 1.0);
		vec3 rc = shade_panel(fabric_u, uv.y, r_width, -slope, -1.0);
		out_col = mix(out_col, vec4(rc, 1.0), right_mask);
	}

	COLOR = out_col;
}
