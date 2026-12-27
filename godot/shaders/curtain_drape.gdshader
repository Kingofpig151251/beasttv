shader_type canvas_item;

// 皇室鈷藍絲絨配色（對齊主舞台 studio-bg-royal.jpg）
uniform vec4 velvet_dark : source_color = vec4(0.024, 0.063, 0.196, 1.0);
uniform vec4 velvet_mid : source_color = vec4(0.075, 0.204, 0.510, 1.0);
uniform vec4 velvet_highlight : source_color = vec4(0.200, 0.435, 0.855, 1.0);
uniform vec4 gold_dark : source_color = vec4(0.66, 0.46, 0.12, 1.0);
uniform vec4 gold_bright : source_color = vec4(1.0, 0.89, 0.46, 1.0);

uniform float fold_count : hint_range(4.0, 16.0) = 8.5;
uniform float trim_width : hint_range(0.008, 0.05) = 0.022;
uniform float sway_time : hint_range(0.0, 100.0) = 0.0;
uniform float backdrop_alpha : hint_range(0.0, 0.6) = 0.0;

// 10 節 1D 物理鏈（0 = 頂部掛環, 9 = 底部下擺），代表左幕內緣 X 位置（0.0 = 全開, 0.505 = 合攏）
uniform float edge_profile[10];

float sample_edge(float y) {
	float fy = clamp(y, 0.0, 1.0) * 9.0;
	int i0 = int(floor(fy));
	int i1 = min(i0 + 1, 9);
	float t = fract(fy);
	// Smooth Hermite interpolation between physics chain nodes
	float st = t * t * (3.0 - 2.0 * t);
	return mix(edge_profile[i0], edge_profile[i1], st);
}

// 多頻不規則布料褶皺高度（0..1）
float pleat_height(float u, float y, float phase_offset, float slope) {
	float bend = slope * 0.22 * (0.3 + 0.7 * y);
	float u_bent = u + bend;
	float p1 = sin(u_bent * fold_count * 6.2831853 + phase_offset);
	float p2 = sin(u_bent * (fold_count * 1.91) * 6.2831853 + 1.4 - y * 1.2 + phase_offset * 0.7);
	float p3 = sin(u_bent * (fold_count * 0.52) * 6.2831853 + 2.7 + sway_time * 0.9);
	float h = p1 * 0.62 + p2 * 0.26 + p3 * 0.12;
	return 0.5 + 0.5 * h;
}

vec3 shade_curtain(float fabric_u, float uv_x, float uv_y, float edge_x, float slope, float side_seed) {
	// 開幕時布料向兩邊擠壓，褶皺視覺變深、法線起伏更強
	float bunch = clamp(0.50 / max(edge_x, 0.09), 1.0, 2.2);

	// 計算褶皺高度與水平斜率（用於 3D 法線打光）
	float du = 0.004;
	float h0 = pleat_height(fabric_u, uv_y, side_seed, slope);
	float h1 = pleat_height(fabric_u + du, uv_y, side_seed, slope);
	float df_du = (h1 - h0) / du;

	// 表面法線：結合褶皺起伏與物理擺動斜率
	vec3 normal = normalize(vec3(-df_du * 0.048 * bunch, -slope * 1.35, 1.0));
	// 舞台頂部中央聚光燈方向
	vec3 light_dir = normalize(vec3(0.5 - uv_x, -0.32 - uv_y * 0.38, 0.86));
	float ndotl = clamp(dot(normal, light_dir) * 0.68 + 0.34, 0.0, 1.0);

	// 天鵝絨 Fresnel 絨毛高光（在摺脊斜角處泛出寶藍絲絨光澤）
	float rim = pow(clamp(1.0 - max(normal.z, 0.0), 0.0, 1.0), 1.65);
	float ridge_mask = smoothstep(0.28, 0.92, h0);
	float top_spot = smoothstep(1.15, 0.05, uv_y) * 0.34;
	float bottom_weight = smoothstep(0.58, 1.0, uv_y) * 0.28;

	// 摺谷環境遮蔽（聚攏時摺谷更深邃）
	float ao = mix(clamp(0.46 - (bunch - 1.0) * 0.10, 0.26, 0.46), 1.0, smoothstep(0.05, 0.78, h0));

	vec3 col = mix(velvet_dark.rgb, velvet_mid.rgb, h0 * ao);
	col *= (0.72 + 0.42 * ndotl);
	col = mix(col, velvet_highlight.rgb, clamp((ridge_mask * 0.36 + rim * 0.48) * (0.55 + top_spot), 0.0, 0.85));
	col *= (1.0 - bottom_weight);

	// 內側金邊滾條（隨物理邊緣弧線自然彎曲）
	float seam_dist = max(0.0, 1.0 - fabric_u) * max(edge_x, 0.001);
	float inner_shadow = smoothstep(trim_width + 0.028, trim_width, seam_dist);
	col *= (1.0 - inner_shadow * 0.36);

	float in_trim = 1.0 - smoothstep(trim_width - 0.0025, trim_width + 0.0015, seam_dist);
	float braid = 0.5 + 0.5 * sin(uv_y * 125.0 + seam_dist * 90.0);
	float sheen = 0.5 + 0.5 * sin(uv_y * 6.0 + sway_time * 1.4);
	vec3 gold_col = mix(gold_dark.rgb, gold_bright.rgb, clamp(0.42 + braid * 0.34 + sheen * 0.26, 0.0, 1.0));
	float pipe_line = smoothstep(0.0035, 0.0, abs(seam_dist - trim_width));
	col = mix(col, gold_col, clamp(in_trim + pipe_line * 0.85, 0.0, 1.0));

	// 中縫極細暗邊，合攏時兩幅布料界線俐落立體
	float seam_bevel = smoothstep(0.003, 0.0, seam_dist);
	col *= (1.0 - seam_bevel * 0.38);
	return col;
}

void fragment() {
	vec2 uv = UV;
	float edge_x = sample_edge(uv.y);
	float edge_up = sample_edge(uv.y - 0.03);
	float edge_dn = sample_edge(uv.y + 0.03);
	float slope = (edge_dn - edge_up) / 0.06;

	// 右幕加入極微幅自然不對稱，令左右兩幅布料更有真實手感
	float asym = sin(uv.y * 5.2 + sway_time * 1.6) * 0.0035 * clamp(edge_x * 2.0, 0.0, 1.0);
	float left_edge = edge_x;
	float right_edge = 1.0 - (edge_x + asym);

	float aa = 0.0022;
	float left_mask = 1.0 - smoothstep(left_edge - aa, left_edge + aa, uv.x);
	float right_mask = smoothstep(right_edge - aa, right_edge + aa, uv.x);

	// 投射落背後舞台場景嘅邊緣軟陰影
	float left_shadow = (1.0 - left_mask) * smoothstep(left_edge + 0.055, left_edge, uv.x) * step(0.005, left_edge);
	float right_shadow = (1.0 - right_mask) * smoothstep(right_edge - 0.055, right_edge, uv.x) * step(0.005, 1.0 - right_edge);
	float cast_shadow = clamp(max(left_shadow, right_shadow) * 0.42, 0.0, 0.42);

	vec4 out_col = vec4(0.015, 0.035, 0.11, clamp(backdrop_alpha + cast_shadow, 0.0, 0.82));

	if (left_mask > 0.001) {
		float fabric_u = clamp(uv.x / max(left_edge, 0.001), 0.0, 1.0);
		vec3 lc = shade_curtain(fabric_u, uv.x, uv.y, left_edge, slope, 0.0);
		out_col = mix(out_col, vec4(lc, 1.0), left_mask);
	}
	if (right_mask > 0.001) {
		float r_width = max(1.0 - right_edge, 0.001);
		float fabric_u = clamp((1.0 - uv.x) / r_width, 0.0, 1.0);
		vec3 rc = shade_curtain(fabric_u, uv.x, uv.y, r_width, -slope, 1.7);
		out_col = mix(out_col, vec4(rc, 1.0), right_mask);
	}

	COLOR = out_col;
}
