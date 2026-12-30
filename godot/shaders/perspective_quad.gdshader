shader_type canvas_item;

uniform sampler2D screen_tex : source_color, filter_linear_mipmap;
// Inverse homography mapping StageCanvas UV (0..1) -> OLED SubViewport UV (0..1).
uniform vec3 inv_h_row0 = vec3(1.0, 0.0, 0.0);
uniform vec3 inv_h_row1 = vec3(0.0, 1.0, 0.0);
uniform vec3 inv_h_row2 = vec3(0.0, 0.0, 1.0);
uniform float scanline_strength : hint_range(0.0, 0.2) = 0.022;
uniform float sheen_strength : hint_range(0.0, 0.25) = 0.048;

void fragment() {
	vec3 hp = vec3(UV.x, UV.y, 1.0);
	float z = dot(inv_h_row2, hp);
	if (abs(z) < 0.0001) {
		discard;
	}
	vec2 q = vec2(dot(inv_h_row0, hp), dot(inv_h_row1, hp)) / z;

	// Rounded OLED glass corner mask
	vec2 c = abs(q - vec2(0.5)) * 2.0;
	vec2 d = max(c - vec2(0.92, 0.90), vec2(0.0));
	float corner_dist = length(d);
	if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0 || corner_dist > 0.08) {
		discard;
	}
	float edge_aa = smoothstep(0.08, 0.055, corner_dist);

	// Base OLED deep royal-navy glass background + projected 2x supersampled SubViewport UI
	vec4 ui = texture(screen_tex, q);
	vec3 glass_bg = vec3(0.020, 0.062, 0.135);
	float rad = length((q - vec2(0.5, 0.42)) * vec2(1.05, 1.15));
	glass_bg += vec3(0.025, 0.090, 0.165) * clamp(1.0 - rad, 0.0, 1.0);

	vec3 col = mix(glass_bg, ui.rgb, ui.a);

	// Subtle horizontal OLED scanlines
	float scan = sin(q.y * 360.0 * 3.14159265) * 0.5 + 0.5;
	col *= 1.0 - scan * scanline_strength;

	// Diagonal top-left glass reflection sheen
	float diag = q.x * 0.72 + q.y * 0.95;
	float sheen = smoothstep(0.66, 0.12, diag) * sheen_strength;
	col += vec3(0.58, 0.86, 1.0) * sheen;

	// Subtle inner bezel vignette
	float edge_x = min(q.x, 1.0 - q.x);
	float edge_y = min(q.y, 1.0 - q.y);
	float vig = smoothstep(0.0, 0.065, min(edge_x, edge_y));
	col *= mix(0.68, 1.0, vig);

	// Faint cyan inner glass rim glow
	float rim = smoothstep(0.022, 0.0, min(edge_x, edge_y)) * 0.22;
	col += vec3(0.32, 0.78, 1.0) * rim;

	COLOR = vec4(col, edge_aa);
}
