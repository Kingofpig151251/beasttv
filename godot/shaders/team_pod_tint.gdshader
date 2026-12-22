shader_type canvas_item;

uniform vec4 dark_color : source_color = vec4(0.06, 0.28, 0.14, 1.0);
uniform vec4 main_color : source_color = vec4(0.20, 0.78, 0.35, 1.0);
uniform vec4 highlight_color : source_color = vec4(0.75, 0.98, 0.80, 1.0);
uniform float focus_boost : hint_range(0.0, 1.0) = 0.0;

void fragment() {
	vec4 tex = texture(TEXTURE, UV);
	float lum = dot(tex.rgb, vec3(0.299, 0.587, 0.114));

	vec3 tinted;
	if (lum < 0.52) {
		float t = clamp(lum / 0.52, 0.0, 1.0);
		tinted = mix(dark_color.rgb, main_color.rgb, t);
	} else {
		float t = clamp((lum - 0.52) / 0.48, 0.0, 1.0);
		tinted = mix(main_color.rgb, highlight_color.rgb, t);
	}

	// 保留最亮處嘅金屬與底座發光白點
	float spec = smoothstep(0.86, 0.99, lum);
	tinted = mix(tinted, vec3(1.0, 0.99, 0.96), spec * 0.82);

	// 焦點／撥選時加入微金高光提亮
	tinted = mix(tinted, tinted * 1.14 + vec3(0.08, 0.06, 0.02), focus_boost);

	COLOR = vec4(tinted, tex.a * COLOR.a);
}
