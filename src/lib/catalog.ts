const productImages = import.meta.glob("../assets/products/*.{jpg,png}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const imgFor = (slug: string) =>
  (slug === "slotted-chhd" || slug === "slotted-chhd-screw"
    ? (productImages["../assets/products/slotted-chhd-screw-main.png"] ??
      productImages["../assets/products/slotted-chhd-screw.jpg"])
    : productImages[`../assets/products/${slug}.jpg`]) ??
  (slug.startsWith("dmegc-")
    ? Object.entries(productImages).find(
        ([k]) =>
          k.includes("dmegc-") &&
          k.includes(slug.includes("21700") ? "21700" : "18650") &&
          k.includes(slug.match(/(2600|2900|3200|4500)/)?.[0] ?? "unmatched"),
      )?.[1]
    : undefined) ??
  (slug.startsWith("hvnex-buck-300")
    ? productImages[
        "../assets/products/hvnex-buck-300w-12a-adjustable-converter-7-32v-in-0-8-28v-out.jpg"
      ]
    : undefined);

export const singleImgFor = (slug: string) =>
  productImages[`../assets/products/${slug}-single.jpg`] ??
  productImages[`../assets/products/${slug}-single.png`] ??
  productImages[`../assets/products/${slug}-single-generated.png`] ??
  (slug === "slotted-chhd"
    ? productImages["../assets/products/slotted-chhd-screw-single.jpg"]
    : undefined) ??
  imgFor(slug);
