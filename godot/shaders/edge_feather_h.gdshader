shader_type canvas_item;

// Subtle horizontal edge feathering so the 16:9 backstage curtains blend
// seamlessly into the full-bleed velvet curtain backdrop on ultrawide (20:9+) screens.
uniform float feather_width : hint_range(0.0, 0.12) = 0.024;

void fragment() {
	vec4 tex = texture(TEXTURE, UV);
	float left_fade = smoothstep(0.0, feather_width, UV.x);
	float right_fade = smoothstep(0.0, feather_width, 1.0 - UV.x);
	float edge_alpha = left_fade * right_fade;
	COLOR = vec4(tex.rgb, tex.a * edge_alpha);
}
