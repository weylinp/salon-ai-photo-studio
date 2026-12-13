export function editPrompt(season: string, style: string) {
  const backgrounds: Record<string, Record<string, string>> = {
    winter: {
      realistic: "an elegant winter pet portrait studio, subtle snow accents, soft warm studio lighting, tasteful evergreen details",
      playful: "a cheerful Christmas-inspired portrait set with tasteful festive decorations, warm lights, and a playful seasonal atmosphere"
    },
    spring: {
      realistic: "a natural spring garden portrait setting with delicate flowers, fresh greenery, soft daylight, and professional depth of field",
      playful: "a bright cheerful spring set with colorful flowers, gentle pastel accents, and playful seasonal details"
    },
    summer: {
      realistic: "a refined summer outdoor portrait setting with warm sunshine, soft greenery, and natural professional lighting",
      playful: "a fun tasteful tropical summer portrait set with bright seasonal colors, subtle palm and sunshine details"
    },
    fall: {
      realistic: "a professional autumn portrait setting with warm foliage, a few tasteful pumpkins, and soft golden light",
      playful: "a playful fall portrait set with pumpkins, colorful autumn leaves, and warm seasonal colors"
    }
  };
  const scene = backgrounds[season]?.[style] ?? backgrounds.winter.realistic;
  return `Edit this ONE original dog photograph. Replace only the background with ${scene}.

SUBJECT PRESERVATION IS THE HIGHEST PRIORITY:
- Keep the exact same dog and preserve its recognizable identity.
- Preserve coat color, texture, markings, face, eyes, nose, ears, body shape, proportions, and expression.
- Keep the dog's pose and body position as close to the original as possible.
- Do not beautify, redesign, re-breed, or invent features.
- Do not add another dog, animal, person, or duplicate subject.
- Do not merge this image with any other image.
- Do not crop off the dog's ears, paws, tail, or body.
- Keep realistic fur edges and natural contact shadows.
- Do not place decorations over the dog.

Create a polished professional pet-grooming portrait with realistic lighting and depth. Minor exposure and contrast improvement is acceptable. The dog must remain the same individual shown in the input. Output one portrait image, no collage, text, logo, or watermark.`;
}
