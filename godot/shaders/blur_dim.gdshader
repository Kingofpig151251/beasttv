shader_type canvas_item;

uniform sampler2D screen_texture : hint_screen_texture, repeat_disable, filter_linear_mipmap;
uniform float blur_radius : hint_range(0.0, 12.0) = 4.0;
uniform float dim_alpha : hint_range(0.0, 1.0) = 0.55;
uniform vec4 dim_color : source_color = vec4(0.047, 0.102, 0.259, 1.0);

void fragment() {
	vec2 px = SCREEN_PIXEL_SIZE * blur_radius;
	vec4 col = vec4(0.0);

	// 9-tap separable-approximation Gaussian kernel
	col += texture(screen_texture, SCREEN_UV + vec2(-px.x, -px.y)) * 0.0625;
	col += texture(screen_texture, SCREEN_UV + vec2(  0.0, -px.y)) * 0.125;
	col += texture(screen_texture, SCREEN_UV + vec2( px.x, -px.y)) * 0.0625;

	col += texture(screen_texture, SCREEN_UV + vec2(-px.x,   0.0)) * 0.125;
	col += texture(screen_texture, SCREEN_UV) * 0.25;
	col += texture(screen_texture, SCREEN_UV + vec2( px.x,   0.0)) * 0.125;

	col += texture(screen_texture, SCREEN_UV + vec2(-px.x,  px.y)) * 0.0625;
	col += texture(screen_texture, SCREEN_UV + vec2(  0.0,  px.y)) * 0.125;
	col += texture(screen_texture, SCREEN_UV + vec2( px.x,  px.y)) * 0.0625;

	// Second wider ring for smoother modal backdrop blur
	vec2 px2 = px * 2.0;
	vec4 wide = vec4(0.0);
	wide += texture(screen_texture, SCREEN_UV + vec2(-px2.x, -px2.y)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2( px2.x, -px2.y)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2(-px2.x,  px2.y)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2( px2.x,  px2.y)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2(-px2.x,    0.0)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2( px2.x,    0.0)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2(   0.0, -px2.y)) * 0.125;
	wide += texture(screen_texture, SCREEN_UV + vec2(   0.0,  px2.y)) * 0.125;

	vec4 blurred = mix(col, wide, 0.35);
	vec3 dimmed = mix(blurred.rgb, dim_color.rgb, dim_alpha);
	COLOR = vec4(dimmed, 1.0);
}
