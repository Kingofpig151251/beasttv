shader_type canvas_item;

uniform vec4 shine_color : source_color = vec4(1.0, 0.96, 0.78, 1.0);
uniform float shine_speed : hint_range(0.1, 4.0) = 1.25;
uniform float shine_width : hint_range(0.02, 0.5) = 0.16;
uniform float shine_angle : hint_range(-1.0, 1.0) = 0.35;
uniform float shine_strength : hint_range(0.0, 1.5) = 0.65;
uniform float glow_strength : hint_range(0.0, 1.0) = 0.18;

void fragment() {
	vec4 tex = texture(TEXTURE, UV);
	vec4 base = tex * COLOR;

	// Diagonal sweeping sheen across the visible glyph/alpha region.
	float cycle = fract(TIME * shine_speed * 0.45);
	float pos = mix(-0.4, 1.4, cycle);
	float diag = UV.x + UV.y * shine_angle;
	float dist = abs(diag - pos);
	float band = smoothstep(shine_width, 0.0, dist);
	band = band * band;

	// Subtle breathing inner glow.
	float pulse = 0.5 + 0.5 * sin(TIME * 3.2);
	float glow = glow_strength * (0.65 + 0.35 * pulse);

	vec3 rgb = base.rgb + shine_color.rgb * (band * shine_strength + glow) * base.a;
	COLOR = vec4(rgb, base.a);
}
