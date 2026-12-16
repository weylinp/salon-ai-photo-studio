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

export function householdPortraitPrompt(season: string, style: string, dogCount: number) {
  const scene = backgrounds[season]?.[style] ?? backgrounds.winter.realistic;
  return `Create ONE cohesive, photorealistic group portrait using the dogs in the reference images. The reference images are separate individual portraits, and each contains one specific dog. Include exactly ${dogCount} dogs in the final image, one for each reference image. Preserve each dog as the same individual shown in its own reference: match its coat colors, markings, face, eyes, nose, ears, size, body proportions, and distinctive features. Keep the dogs visually separate and recognizable; do not blend their features, omit a dog, duplicate a dog, or add another animal. Arrange them naturally together in one group pose with realistic relative sizes, all dogs fully visible, with no ears, paws, or tails cut off. Use a single consistent scene: ${scene}. Give the group a balanced professional pet-photography composition, natural contact shadows, realistic fur, and consistent lighting. Do not reuse the separate backgrounds from the reference portraits. No text, logo, watermark, people, props covering the dogs, or collage/panel layout.`;
}

export function editPrompt(
  season: string,
  style: string,
  focusOnForegroundDog = false,
  refineExistingEdit = false
) {
  const scene = backgrounds[season]?.[style] ?? backgrounds.winter.realistic;
  const foregroundDogInstruction = focusOnForegroundDog
    ? `
OWNER OVERRIDE — FOREGROUND SUBJECT:
- The intended subject is the single prominent dog in the foreground.
- Preserve that foreground dog exactly, including identity, face, coat, markings, proportions, and pose.
- Remove any other partially visible dog or animal in the background, and replace that area with the selected seasonal scene.
- Do not include, duplicate, blend, or reconstruct the background animal in the final portrait.
- Do not change or replace the main foreground dog.
`
    : "";
  const editingGoal = refineExistingEdit
    ? `Refine this existing AI-edited dog portrait. This image is the current AI edit and MUST be used as the starting point; do not go back to or recreate the original grooming-salon photo. Keep the existing seasonal background, composition, pose, framing, lighting, and overall look. Make only the cleanup needed to remove any remaining blue grooming leash, grooming loop, tether, clips, or table attachment. Do not redesign the scene or create a new portrait from scratch.`
    : `Edit this ONE original dog photograph. Replace only the background with ${scene}.`;
  return `${editingGoal}

${refineExistingEdit ? `REFINEMENT MODE — PRESERVE THE EXISTING AI PORTRAIT:
- Treat the supplied image as the approved visual starting point, not as an unedited grooming photo.
- Keep the current seasonal background and composition unchanged.
- Do not restore the grooming salon, grooming table, or original background.
- Do not change the dog's pose, coat styling, face, expression, markings, or proportions.
- Make localized corrections only where grooming equipment remains.
` : ""}

${foregroundDogInstruction}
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

CRITICAL REQUIRED CLEANUP — REMOVE THE BLUE GROOMING LEASH / TABLE LOOP:
- The blue grooming leash or blue nylon grooming loop that tethers the dog to the grooming table MUST be completely removed from the final image.
- Remove the entire restraint assembly, not just the most obvious section: the blue strap/loop, lead, tether, clip, snap hook, metal fastener, connector, and any visible section running to the grooming arm, pole, or table.
- Inspect the dog's neck, chest, back, the space above the dog, and the grooming arm/table area. Do not leave a short blue fragment, thin line, clip, dangling end, shadow, reflection, or partial loop anywhere in the finished portrait.
- If the blue loop crosses the dog's coat, carefully reconstruct the fur underneath it with matching direction, length, texture, color, and markings. The result must look like uninterrupted natural fur, not a blurred or painted patch.
- This blue grooming restraint is salon equipment, NOT the dog's collar. Remove it even when it is attached around the dog's neck.
- Preserve a genuine customer-owned collar, harness, bandana, ID tag, or other normal accessory only when it is clearly separate from the grooming restraint.
- Do not remove, reshape, recolor, shorten, or replace the dog's neck, head, chest, body, or any other anatomy while removing the restraint.

REMOVE ALL OTHER DISTRACTING GROOMING EQUIPMENT:
- Remove every visible grooming loop, restraint loop, restraint lead, leash, tether, grooming arm, table arm, and grooming-table attachment.
- Remove grooming tables, other grooming equipment, clippers, brushes, tools, towels, cords, and distracting salon clutter.
- When removing an object, naturally reconstruct the area behind it with realistic fur only where needed and a coherent seasonal background.
- Do not leave fragments, clips, fasteners, shadows, or reflections from removed equipment.
- If a restraint crosses or partly obscures the dog, remove only the restraint and carefully preserve the underlying dog. Never invent uncertain anatomy or replace the dog's coat with a smooth artificial patch.

Create a polished professional pet-grooming portrait with realistic lighting and depth. Minor exposure and contrast improvement is acceptable. The dog must remain the same individual shown in the input. Output one portrait image, no collage, text, logo, or watermark.`;
}
