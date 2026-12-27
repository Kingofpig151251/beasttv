shader_type canvas_item;

// 純皇室鈷藍絲絨幕布貼圖（純藍深淺垂直布褶，無內建黃條或變形金邊）
uniform sampler2D curtain_tex : source_color, filter_linear_mipmap, repeat_disable;
uniform float has_texture = 1.0;

uniform vec4 fallback_velvet : source_color = vec4(0.075, 0.204, 0.510, 1.0);
uniform float sway_time : hint_range(0.0, 100.0) = 0.0;
uniform float backdrop_alpha : hint_range(0.0, 0.6) = 0.0;
uniform float valance_progress : hint_range(0.0, 1.0) = 0.0;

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

vec3 shade_panel(float dist_from_edge, float edge_width, float uv_y, float slope, float side_sign) {
	// 滑動布料 UV：布褶隨內緣向兩側滑動收摺，僅微幅聚攏（最多 1.24x），避免斜向融化與手風琴壓扁
	float open_ratio = 1.0 - clamp(edge_width / 0.506, 0.0, 1.0);
	float compress = mix(1.0, 1.24, open_ratio);
	float tex_u = clamp(1.0 - (dist_from_edge / 0.515) * compress, 0.0, 1.0);

	// 拉動慣性微幅傾角，保持垂墜自然
	float arch = sin(tex_u * 3.14159265);
	float u_bend = clamp(tex_u + slope * 0.014 * arch * (0.20 + 0.80 * uv_y), 0.0, 1.0);
	float v_wave = clamp(uv_y + sin(tex_u * 10.0 + sway_time * 1.8) * 0.0022 * abs(slope) * arch, 0.0, 1.0);

	vec3 col = fallback_velvet.rgb;
	if (has_texture > 0.5) {
		col = texture(curtain_tex, vec2(u_bend, v_wave)).rgb;
	}

	// 聚攏時微幅加深摺谷立體對比
	float luma = dot(col, vec3(0.299, 0.587, 0.114));
	float fold_contrast = mix(1.0, 0.88 + 0.18 * smoothstep(0.10, 0.58, luma), open_ratio * 0.65);
	col *= fold_contrast;

	// 幕布滑動時隨物理斜率掠過冷調藍絲絨柔光
	float sheen = clamp(slope * side_sign * 0.12, -0.04, 0.08) * smoothstep(0.16, 0.68, luma);
	col += vec3(0.14, 0.34, 0.78) * sheen;

	// 固定螢幕寬度嘅皇室金穗編織鑲邊（由頂到底等寬俐落，絕不隨開合變形）
	float trim_w = 0.0135;
	float piping_shadow = smoothstep(trim_w + 0.012, trim_w, dist_from_edge) * smoothstep(trim_w - 0.002, trim_w + 0.001, dist_from_edge);
	col *= (1.0 - piping_shadow * 0.42);

	float trim_mask = 1.0 - smoothstep(trim_w - 0.0018, trim_w + 0.0012, dist_from_edge);
	if (trim_mask > 0.001) {
		float tn = clamp(dist_from_edge / trim_w, 0.0, 1.0);
		float crown = sin(tn * 3.14159265);
		float braid = 0.5 + 0.5 * sin(uv_y * 210.0 + tn * 10.0 * side_sign);
		float double_cord = smoothstep(0.12, 0.30, tn) * (1.0 - smoothstep(0.70, 0.88, tn));
		vec3 gold_dark = vec3(0.46, 0.31, 0.09);
		vec3 gold_mid = vec3(0.84, 0.65, 0.22);
		vec3 gold_hi = vec3(0.99, 0.89, 0.52);
		vec3 gold_col = mix(gold_dark, gold_mid, 0.35 + 0.65 * crown);
		gold_col = mix(gold_col, gold_hi, double_cord * (0.30 + 0.38 * braid));
		// 金邊內側細微深線，令兩幅幕布合攏中縫立體清晰
		float inner_bevel = smoothstep(0.0026, 0.0, dist_from_edge);
		gold_col *= (1.0 - inner_bevel * 0.45);
		col = mix(col, gold_col, trim_mask);
	}

	// 頂部金穗幕幔（Valance）投射落主幕布上方嘅柔和接觸陰影
	float val_bottom = mix(-0.04, 0.215, valance_progress);
	float val_shadow = valance_progress * (1.0 - smoothstep(val_bottom - 0.02, val_bottom + 0.095, uv_y));
	col *= (1.0 - val_shadow * 0.42);

	return col;
}

void fragment() {
	vec2 uv = UV;
	float edge_x = sample_edge(uv.y);
	float edge_up = sample_edge(uv.y - 0.03);
	float edge_dn = sample_edge(uv.y + 0.03);
	float slope = (edge_dn - edge_up) / 0.06;

	// 右幕極微幅自然不對稱，合攏時歸零確保中縫緊密
	float open_factor = clamp((0.49 - edge_x) * 2.5, 0.0, 1.0) * clamp(edge_x * 3.0, 0.0, 1.0);
	float asym = sin(uv.y * 3.6 + sway_time * 1.4) * 0.0014 * open_factor;
	float left_edge = edge_x;
	float right_edge = 1.0 - (edge_x + asym);

	float aa = 0.0020;
	float left_mask = 1.0 - smoothstep(left_edge - aa, left_edge + aa, uv.x);
	float right_mask = smoothstep(right_edge - aa, right_edge + aa, uv.x);

	// 投射落背後舞台場景嘅邊緣軟陰影
	float left_shadow = (1.0 - left_mask) * smoothstep(left_edge + 0.050, left_edge, uv.x) * step(0.005, left_edge);
	float right_shadow = (1.0 - right_mask) * smoothstep(right_edge - 0.050, right_edge, uv.x) * step(0.005, 1.0 - right_edge);
	float cast_shadow = clamp(max(left_shadow, right_shadow) * 0.38, 0.0, 0.38);

	vec4 out_col = vec4(0.015, 0.035, 0.11, clamp(backdrop_alpha + cast_shadow, 0.0, 0.80));

	if (left_mask > 0.001) {
		float dist_left = max(0.0, left_edge - uv.x);
		vec3 lc = shade_panel(dist_left, max(left_edge, 0.001), uv.y, slope, 1.0);
		out_col = mix(out_col, vec4(lc, 1.0), left_mask);
	}
	if (right_mask > 0.001) {
		float r_width = max(1.0 - right_edge, 0.001);
		float dist_right = max(0.0, uv.x - right_edge);
		vec3 rc = shade_panel(dist_right, r_width, uv.y, -slope, -1.0);
		out_col = mix(out_col, vec4(rc, 1.0), right_mask);
	}

	COLOR = out_col;
}
