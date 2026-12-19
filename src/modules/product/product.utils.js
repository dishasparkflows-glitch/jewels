const mongoose = require('mongoose');
const ApiError = require('../../utils/ApiError');
const { parseJsonArray, slugifyText } = require('../../utils/string');
const { extractKey } = require('../../utils/media');

const resolveMediaKey = (media, fallbackUrl = '') => {
  if (media && typeof media === 'object') {
    if (typeof media.key === 'string' && media.key.trim()) return media.key.trim();
  }
  const url = fallbackUrl || (typeof media === 'string' ? media : media?.url) || '';
  return extractKey(url) || '';
};

const normalizeDisplayMediaItem = (img) => {
  if (!img) return null;
  const url = typeof img === 'string' ? img : img.url;
  if (!url) return null;
  const mediaType = (typeof img === 'object' && img.mediaType) ? img.mediaType : 'image';
  return {
    url,
    key: resolveMediaKey(img, url),
    mediaType,
  };
};

// ------------------------------- resolve metal color info ----------------------------
const resolveMetalColorInfo = (cObj, p = null) => {
  const isObj = typeof cObj === 'object' && cObj !== null;
  let id = isObj ? String(cObj._id || cObj.id || '') : (typeof cObj === 'string' && /^[a-f0-9]{24}$/i.test(cObj) ? cObj : '');
  let name = isObj ? cObj.name || '' : (typeof cObj === 'string' && !/^[a-f0-9]{24}$/i.test(cObj) ? cObj : '');
  let colorCode = isObj ? (cObj.colorCode || cObj.hex || cObj.code || '') : '';
  let colorCodeEnd = isObj ? (cObj.colorCodeEnd || '') : '';

  // If missing name or colorCode, try resolving from p.metalColorIds
  if ((!name || !colorCode) && p) {
    const list = Array.isArray(p.metalColorIds) ? p.metalColorIds : [];
    for (const mc of list) {
      if (!mc) continue;
      const mcIsObj = typeof mc === 'object' && mc !== null;
      const mcId = mcIsObj ? String(mc._id || mc.id || '') : String(mc);
      const mcName = mcIsObj ? mc.name || '' : '';
      if ((id && mcId === id) || (name && mcName && mcName.toLowerCase() === name.toLowerCase())) {
        if (!id && mcId) id = mcId;
        if (!name && mcName) name = mcName;
        if (!colorCode && mcIsObj) colorCode = mc.colorCode || mc.hex || mc.code || '';
        if (!colorCodeEnd && mcIsObj) colorCodeEnd = mc.colorCodeEnd || '';
        break;
      }
    }
  }

  const hex = colorCode || '';

  return { id, name, colorCode, colorCodeEnd, hex };
};

// Lean and aggregate results do not apply schema defaults to existing records.
// ------------------------------- with color statuses ----------------------------
const withColorStatuses = (product) => {
  if (!product) return product;
  if (Array.isArray(product.colorImages)) {
    product.colorImages = product.colorImages.map((ci) => {
      const validImgs = (ci.images || [])
        .map((img) => (typeof img === 'string' ? img : img?.url))
        .filter((url) => url && typeof url === 'string' && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(url));
      const firstPhoto = validImgs[0] || '';
      const resolved = resolveMetalColorInfo(ci.metalColorId, product);

      const sanitizedImages = (ci.images || []).map(normalizeDisplayMediaItem).filter(Boolean);

      return {
        ...ci,
        images: sanitizedImages,
        status: ci.status ?? 'active',
        metalColorId: resolved.name
          ? {
              _id: resolved.id || undefined,
              name: resolved.name,
              colorCode: resolved.colorCode || resolved.hex,
              colorCodeEnd: resolved.colorCodeEnd,
              hex: resolved.hex,
            }
          : (ci.metalColorId || null),
        firstPhoto,
      };
    });
  }

  if (Array.isArray(product.ornate?.ornateImages)) {
    product.ornate.ornateImages = product.ornate.ornateImages.map(normalizeDisplayMediaItem).filter(Boolean);
  }

  if (Array.isArray(product.images)) {
    product.images = product.images.map(normalizeDisplayMediaItem).filter(Boolean);
  }

  if (Array.isArray(product.variants)) {
    const hasCenterConfig = Array.isArray(product.centerDiamondRows) && product.centerDiamondRows.length > 0;
    product.variants = product.variants.map((v) => {
      if (!v) return null;
      const centerWt = v.centerDiamondWeight !== undefined && v.centerDiamondWeight !== null
        ? v.centerDiamondWeight
        : (hasCenterConfig ? (v.caratWeight ?? null) : 0);
      return {
        _id: v._id,
        sku: v.sku || '',
        combination: v.combination || '',
        price: v.price ?? null,
        stock: v.stock ?? 0,
        metalPurityId: v.metalPurityId || null,
        metalColorId: v.metalColorId || null,
        diamondTypeId: v.diamondTypeId || null,
        diamondShapeId: v.diamondShapeId || null,
        diamondColorId: v.diamondColorId || null,
        diamondClarityId: v.diamondClarityId || null,
        caratWeight: v.caratWeight ?? centerWt ?? null,
        centerDiamondWeight: centerWt,
        centerDiamondRate: v.centerDiamondRate ?? null,
        centerDiamondCost: v.centerDiamondCost ?? null,
        sideDiamondWeight: v.sideDiamondWeight ?? null,
        sideDiamondCost: v.sideDiamondCost ?? null,
        colorStoneCost: v.colorStoneCost ?? null,
        colorStoneWeight: v.colorStoneWeight ?? null,
        colorStoneRate: v.colorStoneRate ?? null,
        sideColorStoneCost: v.sideColorStoneCost ?? null,
        sideColorStoneWeight: v.sideColorStoneWeight ?? null,
        sideColorStoneRate: v.sideColorStoneRate ?? null,
        diamondCost: v.diamondCost !== undefined && v.diamondCost !== null
          ? v.diamondCost
          : ((Number(v.centerDiamondCost || 0) + Number(v.sideDiamondCost || 0) + Number(v.colorStoneCost || 0) + Number(v.sideColorStoneCost || 0)) || null),
        metalCost: v.metalCost ?? null,
        metalRate: v.metalRate ?? null,
        metalWeight: v.metalWeight ?? null,
        labourCharge: v.labourCharge ?? null,
        computedMakingCharge: v.computedMakingCharge ?? v.labourCharge ?? null,
        computedGst: v.computedGst ?? null,
        otherAmount: v.otherAmount ?? null,
        isCalculated: v.isCalculated ?? true,
        sizeFrom: v.sizeFrom ?? null,
        sizeTo: v.sizeTo ?? null,
      };
    }).filter(Boolean);
  }

  if (!product.metalColors || !product.metalColors.length) {
    product.metalColors = extractMetalColors(product);
  }
  return product;
};

const sanitizeSingleMediaField = (value) => {
  if (!value) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? { url: trimmed, key: extractKey(trimmed) || '' } : undefined;
  }
  if (typeof value === 'object') {
    let url = value.url;
    while (url && typeof url === 'object') {
      url = url.url;
    }
    if (typeof url === 'string' && url.trim()) {
      const trimmedUrl = url.trim();
      return {
        url: trimmedUrl,
        key: resolveMediaKey(value, trimmedUrl),
      };
    }
  }
  return undefined;
};

// Sanitize and validate colorImages entries for database persistence
// ------------------------------- sanitize color images ----------------------------
const sanitizeColorImages = (colorImages) => {
  if (!Array.isArray(colorImages)) return colorImages;
  return colorImages.map((ci) => {
    if (!ci || typeof ci !== 'object') return null;
    const item = { ...ci };

    // Sanitize metalColorId
    if (item.metalColorId && typeof item.metalColorId === 'object') {
      const extractedId = item.metalColorId._id || item.metalColorId.id;
      if (extractedId && mongoose.isValidObjectId(extractedId)) {
        item.metalColorId = extractedId;
      } else {
        delete item.metalColorId;
      }
    } else if (!item.metalColorId || !mongoose.isValidObjectId(item.metalColorId)) {
      delete item.metalColorId;
    }

    // Sanitize variantIcon to prevent nested objects or empty invalid values
    if (item.variantIcon) {
      const sanitizedIcon = sanitizeSingleMediaField(item.variantIcon);
      if (sanitizedIcon) {
        item.variantIcon = sanitizedIcon;
      } else {
        delete item.variantIcon;
      }
    }

    // Sanitize vto.vtoImage
    if (item.vto && typeof item.vto === 'object') {
      if (item.vto.vtoImage) {
        const sanitizedVtoImg = sanitizeSingleMediaField(item.vto.vtoImage);
        if (sanitizedVtoImg) {
          item.vto = { ...item.vto, vtoImage: sanitizedVtoImg };
        } else {
          const { vtoImage: _removed, ...restVto } = item.vto;
          item.vto = restVto;
        }
      }
    } else if (item.vto !== undefined) {
      delete item.vto;
    }

    // Sanitize images
    if (Array.isArray(item.images)) {
      item.images = item.images.map((img) => {
        if (!img) return null;
        if (typeof img === 'string') {
          const trimmed = img.trim();
          return trimmed ? { url: trimmed, key: extractKey(trimmed) || '', mediaType: 'image' } : null;
        }
        if (typeof img === 'object') {
          const url = typeof img.url === 'string' ? img.url.trim() : '';
          if (!url) return null;
          return {
            url,
            key: resolveMediaKey(img, url),
            mediaType: img.mediaType || (url.endsWith('.mp4') ? 'video' : 'image'),
          };
        }
        return null;
      }).filter(Boolean);
    }

    return item;
  }).filter(Boolean);
};

const PRICING_COMPARISON_KEYS = [
  'sku', 'combination', 'sideDiamondWeight', 'centerDiamondWeight', 'centerDiamondRate',
  'price',
  'metalCost',
  'metalRate',
  'metalWeight',
  'centerDiamondCost',
  'sideDiamondCost',
  'colorStoneCost',
  'colorStoneWeight',
  'sideColorStoneCost',
  'sideColorStoneWeight',
  'computedGst',
  'labourCharge',
  'otherAmount',
];

// ------------------------------- is pricing unchanged ----------------------------
const isPricingUnchanged = (product, result) => {
  if (!product || !result) return false;
  if (result.salePrice !== product.pricing?.salePrice) return false;
  if (!Array.isArray(result.variants) || !Array.isArray(product.variants)) return false;
  if (result.variants.length !== product.variants.length) return false;

  return result.variants.every((v, i) => {
    const origVariant = product.variants[i];
    if (!origVariant) return false;
    return PRICING_COMPARISON_KEYS.every((key) => v[key] === origVariant[key]);
  });
};

// ------------------------------- extract product images ----------------------------
const extractProductImages = (p) => {
  if (!p) return [];
  const images = [];

  // 1. Direct images array (strings or objects with url)
  if (Array.isArray(p.images)) {
    p.images.forEach((img) => {
      const u = typeof img === 'string' ? img : img?.url;
      if (u && typeof u === 'string' && u.trim()) images.push(u.trim());
    });
  }

  // 2. Color images
  if (Array.isArray(p.colorImages)) {
    p.colorImages.forEach((c) => {
      if (Array.isArray(c?.images)) {
        c.images.forEach((img) => {
          const u = typeof img === 'string' ? img : img?.url;
          if (u && typeof u === 'string' && u.trim()) images.push(u.trim());
        });
      }
    });
  }

  // 3. Ornate images (from ERP / R2)
  if (Array.isArray(p.ornate?.ornateImages)) {
    p.ornate.ornateImages.forEach((img) => {
      const u = typeof img === 'string' ? img : img?.url;
      if (u && typeof u === 'string' && u.trim()) images.push(u.trim());
    });
  }

  // 4. Single image fallback
  if (p.image) {
    const u = typeof p.image === 'string' ? p.image : p.image?.url;
    if (u && typeof u === 'string' && u.trim()) images.push(u.trim());
  }

  return [...new Set(images)];
};

const isNonVideoMediaUrl = (url) =>
  typeof url === 'string' &&
  Boolean(url.trim()) &&
  !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(url);

const extractFirstAdminThumbnail = (p) => {
  if (!p) return '';
  const pickFirst = (list = []) => {
    for (const item of list) {
      if (item?.mediaType === 'video') continue;
      const u = typeof item === 'string' ? item : item?.url;
      if (isNonVideoMediaUrl(u)) return u.trim();
    }
    return '';
  };

  if (Array.isArray(p.colorImages)) {
    for (const ci of p.colorImages) {
      const found = pickFirst(ci?.images);
      if (found) return found;
    }
  }
  if (Array.isArray(p.images)) {
    const fromImages = pickFirst(p.images);
    if (fromImages) return fromImages;
  }
  if (Array.isArray(p.ornate?.ornateImages)) {
    const fromOrnate = pickFirst(p.ornate.ornateImages);
    if (fromOrnate) return fromOrnate;
  }
  const single = typeof p.image === 'string' ? p.image : p.image?.url;
  return isNonVideoMediaUrl(single) ? single.trim() : '';
};

// ------------------------------- format admin product list row ----------------------------
const formatAdminListProduct = (p) => {
  if (!p) return null;
  const thumbnail = extractFirstAdminThumbnail(p);
  const salePrice = p.pricing?.salePrice ?? p.price;
  const rate = p.pricing?.rate ?? p.rate;
  return {
    _id: p._id,
    basicInfo: {
      title: p.basicInfo?.title || '',
      sku: p.basicInfo?.sku || '',
      slug: p.basicInfo?.slug || '',
    },
    ...(thumbnail ? { thumbnail, image: { url: thumbnail } } : {}),
    pricing: {
      ...(salePrice !== undefined ? { salePrice } : {}),
      ...(p.pricing?.mrp !== undefined ? { mrp: p.pricing.mrp } : {}),
      ...(p.pricing?.calculatedPrice !== undefined ? { calculatedPrice: p.pricing.calculatedPrice } : {}),
      ...(p.pricing?.ornatePrice !== undefined ? { ornatePrice: p.pricing.ornatePrice } : {}),
      ...(rate !== undefined ? { rate } : {}),
    },
    ...(p.price !== undefined || salePrice !== undefined ? { price: p.price ?? salePrice } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(p.carat !== undefined ? { carat: p.carat } : {}),
    ...(p.typeId ? { typeId: p.typeId } : {}),
    ...(p.shapeId ? { shapeId: p.shapeId } : {}),
    ...(p.colorId ? { colorId: p.colorId } : {}),
    ...(p.clarityId ? { clarityId: p.clarityId } : {}),
    specifications: {
      ...(p.specifications?.metalWeight !== undefined ? { metalWeight: p.specifications.metalWeight } : {}),
    },
    stockStatus: p.stockStatus || '',
    demoMetrics: {
      soldCount: p.demoMetrics?.soldCount ?? 0,
      reviewCount: p.demoMetrics?.reviewCount ?? 0,
      ...(p.demoMetrics?.rating !== undefined ? { rating: p.demoMetrics.rating } : {}),
    },
    visibility: {
      web: p.visibility?.web !== false,
      app: p.visibility?.app !== false,
    },
    status: p.status || 'draft',
    productType: p.productType || '',
    isOrnate: Boolean(p.isOrnate),
    categories: (Array.isArray(p.categoryIds) ? p.categoryIds : []).map((c) =>
      typeof c === 'object' && c !== null
        ? { _id: c._id, name: c.name || '', type: c.type || '' }
        : { _id: c }
    ),
    categoryNames: (Array.isArray(p.categoryIds) ? p.categoryIds : [])
      .map((c) => (typeof c === 'object' && c !== null ? c.name : ''))
      .filter(Boolean),
    meta: {
      createdAt: p.meta?.createdAt || null,
    },
    ...(p.ornate?.tagNo
      ? {
          ornate: {
            tagNo: p.ornate.tagNo,
          },
        }
      : {}),
  };
};

// ------------------------------- extract metal colors ----------------------------
const extractMetalColors = (p) => {
  if (!p) return [];
  const colorMap = new Map();

  const sourceColorImages = Array.isArray(p.colorImages) ? p.colorImages : [];

  // 1. Process colorImages rows
  for (const row of sourceColorImages) {
    if (!row || row.status === 'inactive') continue;
    const cObj = row.metalColorId;
    const resolved = resolveMetalColorInfo(cObj, p);
    const key = (resolved.name || resolved.id || resolved.hex || '').toLowerCase().trim();
    if (!key) continue;

    const validImages = (row.images || [])
      .map((img) => (typeof img === 'string' ? img : img?.url))
      .filter((url) => url && typeof url === 'string' && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(url));

    const firstPhoto = validImages[0] || '';

    colorMap.set(key, {
      _id: resolved.id || undefined,
      name: resolved.name || key,
      colorCode: resolved.colorCode,
      colorCodeEnd: resolved.colorCodeEnd,
      hex: resolved.hex,
      firstPhoto,
      images: validImages,
    });
  }

  // 2. Also process metalColorIds
  const sourceMetalColors = Array.isArray(p.metalColorIds) ? p.metalColorIds : [];

  for (const mc of sourceMetalColors) {
    if (!mc) continue;
    const resolved = resolveMetalColorInfo(mc, p);
    const key = (resolved.name || resolved.id || resolved.hex || '').toLowerCase().trim();
    if (!key) continue;

    if (colorMap.has(key)) {
      const existing = colorMap.get(key);
      if (!existing._id && resolved.id) existing._id = resolved.id;
      if (!existing.name && resolved.name) existing.name = resolved.name;
      if (!existing.colorCode && resolved.colorCode) existing.colorCode = resolved.colorCode;
      if (!existing.colorCodeEnd && resolved.colorCodeEnd) existing.colorCodeEnd = resolved.colorCodeEnd;
      if (!existing.hex && resolved.hex) existing.hex = resolved.hex;
    } else {
      let matchedPhoto = '';
      let matchedImages = [];
      for (const row of sourceColorImages) {
        if (!row || row.status === 'inactive') continue;
        const rResolved = resolveMetalColorInfo(row.metalColorId, p);
        if (
          (resolved.id && rResolved.id && resolved.id === rResolved.id) ||
          (resolved.name && rResolved.name && resolved.name.toLowerCase() === rResolved.name.toLowerCase())
        ) {
          matchedImages = (row.images || [])
            .map((img) => (typeof img === 'string' ? img : img?.url))
            .filter((url) => url && typeof url === 'string' && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(url));
          matchedPhoto = matchedImages[0] || '';
          break;
        }
      }

      colorMap.set(key, {
        _id: resolved.id || undefined,
        name: resolved.name || key,
        colorCode: resolved.colorCode,
        colorCodeEnd: resolved.colorCodeEnd,
        hex: resolved.hex,
        firstPhoto: matchedPhoto,
        images: matchedImages,
      });
    }
  }

  return Array.from(colorMap.values());
};

// ------------------------------- format color images ----------------------------
const formatColorImages = (colorImages, p = null) => {
  if (!Array.isArray(colorImages)) return [];
  return colorImages
    .map((ci) => {
      if (!ci) return null;
      const resolved = resolveMetalColorInfo(ci.metalColorId, p);

      const validImages = (ci.images || [])
        .map((img) => (typeof img === 'string' ? img : img?.url))
        .filter((url) => url && typeof url === 'string' && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(url));

      const firstPhoto = validImages[0] || '';

      return {
        status: ci.status || 'active',
        metalColorId: {
          _id: resolved.id || undefined,
          name: resolved.name || '',
          colorCode: resolved.colorCode || resolved.hex,
          colorCodeEnd: resolved.colorCodeEnd,
          hex: resolved.hex,
        },
        firstPhoto,
        images: (ci.images || []).map((img) =>
          typeof img === 'string'
            ? { url: img, mediaType: 'image' }
            : { url: img?.url, mediaType: img?.mediaType || 'image', key: img?.key }
        ),
      };
    })
    .filter(Boolean);
};

// ------------------------------- format storefront product ----------------------------
const formatStorefrontProduct = (p) => {
  if (!p) return null;
  const isGroup = Boolean(p.isGroup);
  let title = p.basicInfo?.title || p.groupName || p.name || 'Untitled product';
  let slug = p.basicInfo?.slug || p.slug || '';

  // Clean trailing sequence numbers if present (e.g. -000030)
  if (slug && /-\d{6}$/.test(slug)) {
    slug = slug.replace(/-\d{6}$/, '');
  }

  // If title was auto-generated with " - <barcode>" on single-product items, clean it
  if (title && (p.variantCount <= 1 || !isGroup) && title.includes(' - ')) {
    const parts = title.split(' - ');
    if (parts.length === 2 && /^\d+$/.test(parts[1].trim())) {
      title = parts[0].trim();
    }
  }

  const description = p.basicInfo?.description || p.description || '';
  const images = extractProductImages(p);

  const salePrice = Number(p.pricing?.salePrice ?? p.price ?? 0);
  const pType = String(p.productType || '').toLowerCase();
  const isGold = pType === 'gold';
  const isDiamond = pType === 'diamond';
  const mrp = isGold ? salePrice : Number(p.pricing?.mrp ?? p.pricing?.salePrice ?? p.price ?? 0);

  let minPrice = 0;
  let maxPrice = 0;

  if (Array.isArray(p.variants) && p.variants.length > 0) {
    const variantPrices = p.variants
      .map((v) => Number(v.price || 0))
      .filter((pr) => pr > 0);
    if (variantPrices.length > 0) {
      minPrice = Math.min(...variantPrices);
      maxPrice = Math.max(...variantPrices);
    }
  }

  const isFixedPrice = pType === 'silver' || isDiamond || Boolean(p.isOrnate);
  if (isFixedPrice) {
    minPrice = salePrice;
    maxPrice = salePrice;
  } else {
    if (!minPrice) minPrice = salePrice;
    if (!maxPrice) maxPrice = minPrice;
  }

  const categoryIds = p.categoryIds || [];
  const menuItemIds = p.menuItemIds || [];
  const gender = p.basicInfo?.gender || [];

  const metalColors = extractMetalColors(p);
  const colorImages = formatColorImages(p.colorImages || [], p);
  const metalColorIds = Array.isArray(p.metalColorIds) ? p.metalColorIds : [];

  let selectedAttributes = undefined;
  if (p.productType === 'gold') {
    const firstVariant = Array.isArray(p.variants) && p.variants[0] ? p.variants[0] : null;
    const firstCenterRow = Array.isArray(p.centerDiamondRows) && p.centerDiamondRows[0] ? p.centerDiamondRows[0] : null;
    const firstMetalColor = metalColors[0]?.id || (Array.isArray(p.metalColorIds) ? p.metalColorIds[0] : null);

    selectedAttributes = {
      metalPurity: firstVariant?.metalPurityId || (Array.isArray(p.metalPurityIds) ? p.metalPurityIds[0] : null) || null,
      metalColor: firstVariant?.metalColorId || firstMetalColor || null,
      diamondType: firstVariant?.diamondTypeId || firstCenterRow?.diamondTypeId || null,
      diamondShape: firstVariant?.diamondShapeId || firstCenterRow?.diamondShapeId || null,
      diamondClarity: firstVariant?.diamondClarityId || firstCenterRow?.diamondClarityId || null,
      diamondColor: firstVariant?.diamondColorId || firstCenterRow?.diamondColorId || null,
      caratWeight: Number(firstVariant?.caratWeight ?? firstCenterRow?.caratWeight ?? 1.5),
      size: null,
      sizeRange: null,
    };
  } else if (isDiamond) {
    selectedAttributes = {
      diamondType: p.typeId?.name || '',
      diamondShape: p.shapeId?.name || '',
      diamondColor: p.colorId?.name || '',
      diamondClarity: p.clarityId?.name || '',
      caratWeight: p.carat != null ? Number(p.carat) : null,
    };
  }

  const rateVal = p.rate ?? p.pricing?.rate;

  return {
    _id: p._id,
    images,
    image: images[0] || '',
    metalColors,
    colorImages,
    metalColorIds,
    basicInfo: {
      title,
      slug,
      ...(p.basicInfo?.sku ? { sku: p.basicInfo.sku } : {}),
      description,
      gender,
    },
    pricing: {
      salePrice,
      mrp,
      ...(rateVal !== undefined ? { rate: Number(rateVal) } : {}),
      minPrice,
      maxPrice,
    },
    ...(isDiamond || p.carat !== undefined ? { carat: p.carat } : {}),
    ...(isDiamond || rateVal !== undefined ? { rate: Number(rateVal || 0) } : {}),
    ...(p.typeId ? { typeId: leanRefItem(p.typeId) } : {}),
    ...(p.shapeId ? { shapeId: leanRefItem(p.shapeId) } : {}),
    ...(p.colorId ? { colorId: leanRefItem(p.colorId) } : {}),
    ...(p.clarityId ? { clarityId: leanRefItem(p.clarityId) } : {}),
    isGroup,
    variantCount: p.variantCount || 0,
    categoryIds,
    menuItemIds,
    productType: p.productType || '',
    stockStatus: p.stockStatus || '',
    selectedAttributes,
  };
};

// ------------------------------- format home product ----------------------------
const formatHomeProduct = (p) => {
  return formatStorefrontProduct(p);
};

const pickStorefrontVariant = (variants, selectedAttributes = {}) => {
  if (!Array.isArray(variants) || variants.length === 0) return null;
  if (!selectedAttributes || Object.keys(selectedAttributes).length === 0) {
    return variants[0];
  }

  const normP = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/kt\b/gi, 'k')
      .replace(/\s*gold/gi, '')
      .trim();

  const matchesByCriteria = (includeOptionalDiamondMeta = true) =>
    variants.find((v) => {
      if (selectedAttributes.metalPurity && v.metalPurityId) {
        const vPurity = typeof v.metalPurityId === 'object' ? (v.metalPurityId?.name || '') : '';
        const vPurityId = String(v.metalPurityId?._id || v.metalPurityId || '');
        const target = String(selectedAttributes.metalPurity);
        if (
          vPurityId !== target &&
          vPurity.toLowerCase() !== target.toLowerCase() &&
          normP(vPurity) !== normP(target)
        ) {
          return false;
        }
      }

      if (selectedAttributes.metalColor && v.metalColorId) {
        const vColorName = typeof v.metalColorId === 'object' ? (v.metalColorId?.name || '') : '';
        const vColorId = String(v.metalColorId?._id || v.metalColorId || '');
        const target = String(selectedAttributes.metalColor);
        if (vColorId !== target && vColorName.toLowerCase() !== target.toLowerCase()) {
          return false;
        }
      }

      if (
        selectedAttributes.caratWeight !== undefined &&
        selectedAttributes.caratWeight !== '' &&
        selectedAttributes.caratWeight !== null
      ) {
        const ct = Number(v.centerDiamondWeight || v.colorStoneWeight || v.caratWeight || 0);
        if (ct !== Number(selectedAttributes.caratWeight)) return false;
      }

      if (selectedAttributes.diamondColor && v.diamondColorId) {
        const target = String(selectedAttributes.diamondColor);
        const vColId = String(v.diamondColorId?._id || v.diamondColorId || '');
        const vCol = typeof v.diamondColorId === 'object' ? (v.diamondColorId?.name || '') : '';
        if (vColId !== target && vCol.toLowerCase() !== target.toLowerCase()) {
          return false;
        }
      }

      if (selectedAttributes.diamondClarity && v.diamondClarityId) {
        const target = String(selectedAttributes.diamondClarity);
        const vClaId = String(v.diamondClarityId?._id || v.diamondClarityId || '');
        const vCla = typeof v.diamondClarityId === 'object' ? (v.diamondClarityId?.name || '') : '';
        if (vClaId !== target && vCla.toLowerCase() !== target.toLowerCase()) {
          return false;
        }
      }

      if (selectedAttributes.diamondQuality) {
        const colName = typeof v.diamondColorId === 'object' ? (v.diamondColorId?.name || '') : '';
        const claName = typeof v.diamondClarityId === 'object' ? (v.diamondClarityId?.name || '') : '';
        const q = [colName, claName].filter(Boolean).join(' · ');
        if (q !== selectedAttributes.diamondQuality) return false;
      }

      if (includeOptionalDiamondMeta) {
        if (selectedAttributes.diamondType && v.diamondTypeId) {
          const target = String(selectedAttributes.diamondType);
          const vTypeId = String(v.diamondTypeId?._id || v.diamondTypeId || '');
          const vType = typeof v.diamondTypeId === 'object' ? (v.diamondTypeId?.name || '') : '';
          if (vTypeId !== target && vType.toLowerCase() !== target.toLowerCase()) {
            return false;
          }
        }

        if (selectedAttributes.diamondShape && v.diamondShapeId) {
          const target = String(selectedAttributes.diamondShape);
          const vShapeId = String(v.diamondShapeId?._id || v.diamondShapeId || '');
          const vShape = typeof v.diamondShapeId === 'object' ? (v.diamondShapeId?.name || '') : '';
          if (vShapeId !== target && vShape.toLowerCase() !== target.toLowerCase()) {
            return false;
          }
        }
      }

      if (selectedAttributes.sizeRange && v.sizeFrom !== undefined && v.sizeTo !== undefined) {
        const rangeStr = `${v.sizeFrom}-${v.sizeTo}`;
        const target = String(selectedAttributes.sizeRange);
        const numSize = Number(target);
        const inRange = !Number.isNaN(numSize) && numSize >= Number(v.sizeFrom) && numSize <= Number(v.sizeTo);
        if (target !== rangeStr && !inRange) {
          return false;
        }
      }

      return true;
    }) || null;

  return matchesByCriteria(true) || matchesByCriteria(false);
};

const computeDiamondPresent = (p) => {
  const hasColorStone = p.stoneConfigType === 'colorStone' && Array.isArray(p.colorStoneRows) && p.colorStoneRows.length > 0;
  const hasSideColorStone = Array.isArray(p.sideColorStoneRows) && p.sideColorStoneRows.some((r) => parseFloat(r?.caratWeight) > 0);
  const hasSideDiamond = Array.isArray(p.sideDiamondRows) && p.sideDiamondRows.some((r) => parseInt(r?.pieces, 10) > 0 || parseFloat(r?.caratWeight) > 0);
  const hasCenter = (Array.isArray(p.centerDiamondRows) && p.centerDiamondRows.length > 0) || hasColorStone;
  const hasSide = hasSideDiamond || hasSideColorStone;
  if (hasCenter && hasSide) return 'centerandside';
  if (hasColorStone) return 'colorstone';
  if (hasCenter) return 'center';
  if (hasSide) return 'side';
  return 'none';
};

const buildDynamicOptions = (p, metalColors = [], effectiveMetalPurityIds = []) => {
  const rawVariants = Array.isArray(p.variants) ? p.variants : [];
  const allDiamondSources = [
    ...rawVariants,
    ...(Array.isArray(p.centerDiamondRows) ? p.centerDiamondRows : []),
    ...(Array.isArray(p.sideDiamondRows) ? p.sideDiamondRows : []),
    ...(Array.isArray(p.colorStoneRows) ? p.colorStoneRows : []),
  ];

  const getUniqueRefItems = (field) => {
    const seen = new Set();
    const result = [];
    for (const src of allDiamondSources) {
      if (!src) continue;
      const item = src[field];
      if (!item) continue;
      const key = String(item._id || item.id || item);
      if (!seen.has(key)) {
        seen.add(key);
        result.push(item);
      }
    }
    return result;
  };

  const puritySeen = new Set();
  const metalPurities = [];
  for (const mp of [...effectiveMetalPurityIds, ...rawVariants.map((v) => v?.metalPurityId)]) {
    if (!mp || typeof mp !== 'object') continue;
    const key = String(mp._id || mp.id || '');
    if (key && !puritySeen.has(key)) {
      puritySeen.add(key);
      metalPurities.push(mp);
    }
  }

  const combinedMetals = [];
  const metalSeen = new Set();
  for (const purity of metalPurities) {
    const pId = String(purity._id || purity.id || '');
    const pName = purity.name || '';
    const kMatch = pName.match(/\d+K/i);
    const shortName = kMatch
      ? kMatch[0].toUpperCase()
      : pName.toLowerCase().includes('silver')
        ? 'SS'
        : pName.toLowerCase().includes('platinum')
          ? 'PT'
          : pName.slice(0, 3).toUpperCase();

    for (const color of metalColors) {
      const cId = String(color._id || color.id || '');
      const key = `${pId}_${cId || color.name}`;
      if (metalSeen.has(key)) continue;
      metalSeen.add(key);
      const start = color.colorCode || '#F9E498';
      const end = color.colorCodeEnd || start;
      combinedMetals.push({
        metalPurityId: purity._id || purity.id,
        metalColorId: color._id || color.id,
        label: `${pName} ${color.name || ''}`.trim(),
        shortName,
        colorCode: `linear-gradient(135deg, ${end} 0%, ${start} 45%, ${start} 55%, ${end} 100%)`,
      });
    }
  }

  const qualityMap = new Map();
  for (const src of allDiamondSources) {
    if (!src || !src.diamondColorId || !src.diamondClarityId) continue;
    const cId = String(src.diamondColorId._id || src.diamondColorId);
    const clId = String(src.diamondClarityId._id || src.diamondClarityId);
    const key = `${cId}_${clId}`;
    if (!qualityMap.has(key)) {
      const cName = typeof src.diamondColorId === 'object' ? (src.diamondColorId.name || '') : '';
      const clName = typeof src.diamondClarityId === 'object' ? (src.diamondClarityId.name || '') : '';
      qualityMap.set(key, {
        diamondColor: src.diamondColorId,
        diamondClarity: src.diamondClarityId,
        label: `${cName} ${clName}`.trim(),
      });
    }
  }

  const seenRanges = new Set();
  const sizeRanges = [];
  for (const src of [...rawVariants, ...(Array.isArray(p.sideDiamondRows) ? p.sideDiamondRows : [])]) {
    if (src?.sizeFrom !== undefined && src?.sizeTo !== undefined && src.sizeFrom !== null && src.sizeTo !== null) {
      const rangeKey = `${src.sizeFrom}-${src.sizeTo}`;
      if (!seenRanges.has(rangeKey)) {
        seenRanges.add(rangeKey);
        sizeRanges.push({
          _id: rangeKey,
          name: `${src.sizeFrom} - ${src.sizeTo} mm`,
          sizeFrom: src.sizeFrom,
          sizeTo: src.sizeTo,
        });
      }
    }
  }

  const caratSet = new Set();
  const caratWeights = [];
  for (const src of [...rawVariants, ...(Array.isArray(p.centerDiamondRows) ? p.centerDiamondRows : []), ...(Array.isArray(p.colorStoneRows) ? p.colorStoneRows : [])]) {
    const wt = src?.caratWeight;
    if (wt !== undefined && wt !== null && Number(wt) > 0) {
      const key = String(wt);
      if (!caratSet.has(key)) {
        caratSet.add(key);
        caratWeights.push(Number(wt));
      }
    }
  }
  caratWeights.sort((a, b) => a - b);

  return {
    combinedMetals,
    combinedQualities: Array.from(qualityMap.values()),
    diamondTypes: getUniqueRefItems('diamondTypeId'),
    diamondShapes: getUniqueRefItems('diamondShapeId'),
    caratWeights,
    sizeRanges,
    metalPurities,
    metalColors,
    diamondClarities: getUniqueRefItems('diamondClarityId'),
    diamondColors: getUniqueRefItems('diamondColorId'),
  };
};

const extractRefIdAndName = (item) => {
  if (!item) return { id: null, name: '' };
  if (typeof item === 'object') {
    const id = item._id ? String(item._id) : (item.id ? String(item.id) : null);
    return { id, name: item.name || '' };
  }
  const str = String(item).trim();
  const isId = /^[a-f0-9]{24}$/i.test(str);
  return { id: isId ? str : null, name: isId ? '' : str };
};

const leanRefItem = (item) => {
  if (!item || typeof item !== 'object') return item;
  const out = { _id: item._id || item.id, name: item.name || '' };
  if (item.image?.url) out.image = { url: item.image.url };
  else if (typeof item.image === 'string' && item.image) out.image = item.image;
  return out;
};

const leanStoneRows = (rows) =>
  (Array.isArray(rows) ? rows : []).map((r) => {
    if (!r || typeof r !== 'object') return r;
    const out = {};
    if (r.diamondTypeId) out.diamondTypeId = leanRefItem(r.diamondTypeId);
    else if (r.diamondType) out.diamondType = leanRefItem(r.diamondType);
    if (r.diamondShapeId) out.diamondShapeId = leanRefItem(r.diamondShapeId);
    else if (r.diamondShape) out.diamondShape = leanRefItem(r.diamondShape);
    if (r.diamondColorId) out.diamondColorId = leanRefItem(r.diamondColorId);
    if (r.diamondClarityId) out.diamondClarityId = leanRefItem(r.diamondClarityId);
    if (r.caratWeight !== undefined && r.caratWeight !== null) out.caratWeight = Number(r.caratWeight);
    if (r.pieces !== undefined && r.pieces !== null) out.pieces = Number(r.pieces);
    if (r.sizeFrom !== undefined && r.sizeFrom !== null) out.sizeFrom = Number(r.sizeFrom);
    if (r.sizeTo !== undefined && r.sizeTo !== null) out.sizeTo = Number(r.sizeTo);
    if (Number(r.priceINR || 0) > 0) out.priceINR = Number(r.priceINR);
    if (Number(r.pricePerCarat || 0) > 0) out.pricePerCarat = Number(r.pricePerCarat);
    return out;
  });

const mapStorefrontVariants = (p, metalColors = [], selectedMetalColor = '') => {
  const centerDiamondRows = Array.isArray(p.centerDiamondRows) ? p.centerDiamondRows : [];
  const colorStoneRows = Array.isArray(p.colorStoneRows) ? p.colorStoneRows : [];
  const sideDiamondRows = Array.isArray(p.sideDiamondRows) ? p.sideDiamondRows : [];
  const centerPieces = (centerDiamondRows.length > 0 || colorStoneRows.length > 0) ? 1 : 0;

  return (Array.isArray(p.variants) ? p.variants : []).map((v) => {
    const purity = extractRefIdAndName(v.metalPurityId);
    const color = extractRefIdAndName(v.diamondColorId);
    const clarity = extractRefIdAndName(v.diamondClarityId);
    const dType = extractRefIdAndName(v.diamondTypeId);
    const shape = extractRefIdAndName(v.diamondShapeId);
    const mColor = extractRefIdAndName(v.metalColorId);

    const hasCenterConfig = centerDiamondRows.length > 0;
    const centerWt = v.centerDiamondWeight !== undefined && v.centerDiamondWeight !== null
      ? Number(v.centerDiamondWeight)
      : (hasCenterConfig ? Number(v.caratWeight || 0) : 0);

    const varTypeId = dType.id || '';
    const sidePieces = sideDiamondRows
      .filter((row) => {
        const rowTypeId = String(row?.diamondTypeId?._id || row?.diamondTypeId || '');
        return !varTypeId || !rowTypeId || rowTypeId === varTypeId;
      })
      .reduce((acc, row) => acc + (Number(row?.pieces) || 0), 0);
    const totalPieces = centerPieces + sidePieces;

    // Resolve color name & ID from explicit selection, variant, combination text, or metalColors fallback
    let resolvedColorName = mColor.name || '';
    let resolvedColorId = mColor.id || null;
    if (!resolvedColorName && metalColors.length > 0) {
      const pref = String(selectedMetalColor || resolvedColorId || '').toLowerCase();
      let matchedColor = pref
        ? metalColors.find(
            (c) => String(c._id || '').toLowerCase() === pref || String(c.name || '').toLowerCase() === pref
          )
        : null;
      if (!matchedColor && v.combination) {
        const comboLower = v.combination.toLowerCase();
        matchedColor = metalColors.find((c) => c.name && comboLower.includes(c.name.toLowerCase())) || null;
      }
      if (!matchedColor) {
        matchedColor = metalColors.find((c) => c.name.toLowerCase().includes('yellow')) || metalColors[0];
      }
      if (matchedColor) {
        resolvedColorName = matchedColor.name;
        if (!resolvedColorId && matchedColor._id) resolvedColorId = String(matchedColor._id);
      }
    }

    const item = {
      _id: v._id,
      sku: v.sku || '',
      combination: v.combination || '',
      price: Number(v.price || 0),
      ...(Number(v.otherAmount || 0) > 0 ? { otherAmount: Number(v.otherAmount) } : {}),
      stock: v.stock !== undefined ? v.stock : 10,
      caratWeight: Number(v.caratWeight || centerWt || 0),
      centerDiamondWeight: centerWt,
      centerDiamondCost: Number(v.centerDiamondCost || 0),
      colorStoneCost: Number(v.colorStoneCost || 0),
      colorStoneWeight: Number(v.colorStoneWeight || 0),
      ...(Number(v.colorStoneCost || 0) > 0 || Number(v.colorStoneWeight || 0) > 0
        ? { colorStoneRate: Number(v.colorStoneRate || 3000) }
        : {}),
      sideDiamondWeight: Number(v.sideDiamondWeight || 0),
      sideDiamondCost: Number(v.sideDiamondCost || 0),
      sideColorStoneCost: Number(v.sideColorStoneCost || 0),
      sideColorStoneWeight: Number(v.sideColorStoneWeight || 0),
      ...(Number(v.sideColorStoneCost || 0) > 0 || Number(v.sideColorStoneWeight || 0) > 0
        ? { sideColorStoneRate: Number(v.sideColorStoneRate || 3000) }
        : {}),
      diamondCost: Number(
        v.diamondCost !== undefined && v.diamondCost !== null
          ? v.diamondCost
          : (Number(v.centerDiamondCost || 0) + Number(v.sideDiamondCost || 0))
      ),
      metalCost: Number(v.metalCost || 0),
      metalRate: Number(v.metalRate || 0),
      metalWeight: Number(v.metalWeight || 0),
      labourCharge: Number(v.labourCharge ?? v.computedMakingCharge ?? 0),
      computedGst: Number(v.computedGst || 0),
      centerPieces,
      sidePieces,
      totalPieces,
    };

    if (v.sizeFrom !== undefined && v.sizeFrom !== null) item.sizeFrom = Number(v.sizeFrom);
    if (v.sizeTo !== undefined && v.sizeTo !== null) item.sizeTo = Number(v.sizeTo);
    if (purity.name) item.metalPurity = purity.name;
    if (purity.id) item.metalPurityId = purity.id;
    if (color.name) item.diamondColor = color.name;
    if (color.id) item.diamondColorId = color.id;
    if (clarity.name) item.diamondClarity = clarity.name;
    if (clarity.id) item.diamondClarityId = clarity.id;
    if (dType.name) item.diamondType = dType.name;
    if (dType.id) item.diamondTypeId = dType.id;
    if (shape.name) item.diamondShape = shape.name;
    if (shape.id) item.diamondShapeId = shape.id;
    if (resolvedColorName) item.metalColor = resolvedColorName;
    if (resolvedColorId) item.metalColorId = resolvedColorId;

    return item;
  });
};

const formatStorefrontVariantResult = (p, selectedAttributes = {}) => {
  if (!p) return null;
  const rawMetalColors = extractMetalColors(p);
  const variants = mapStorefrontVariants(p, rawMetalColors, selectedAttributes?.metalColor || '');
  const matched = pickStorefrontVariant(variants, selectedAttributes);
  return {
    _id: p._id,
    variants: matched ? [matched] : [],
  };
};

// ------------------------------- format storefront product detail ----------------------------
const formatStorefrontProductDetail = (p, options = {}) => {
  if (!p) return null;

  const vtoMap = options.vtoMap || {};
  const title = p.basicInfo?.title || '';
  const slug = p.basicInfo?.slug || '';
  const sku = p.basicInfo?.sku || '';
  const description = p.basicInfo?.description || '';
  const gender = p.basicInfo?.gender || [];

  const salePrice = Number(p.pricing?.salePrice ?? p.price ?? 0);
  const pType = String(p.productType || '').toLowerCase();
  const isGold = pType === 'gold';
  const isDiamond = pType === 'diamond';
  const mrp = isGold ? salePrice : Number(p.pricing?.mrp ?? p.pricing?.salePrice ?? p.price ?? 0);

  let minPrice = 0;
  let maxPrice = 0;

  if (Array.isArray(p.variants) && p.variants.length > 0) {
    const variantPrices = p.variants
      .map((v) => Number(v.price || 0))
      .filter((pr) => pr > 0);
    if (variantPrices.length > 0) {
      minPrice = Math.min(...variantPrices);
      maxPrice = Math.max(...variantPrices);
    }
  }

  const isFixedPrice = pType === 'silver' || isDiamond || Boolean(p.isOrnate);
  if (isFixedPrice) {
    minPrice = salePrice;
    maxPrice = salePrice;
  } else {
    if (!minPrice) minPrice = salePrice;
    if (!maxPrice) maxPrice = minPrice;
  }
  const rawColorImages = Array.isArray(p.colorImages) ? p.colorImages : [];
  const colorImages = rawColorImages
    .filter(Boolean)
    .map((ci) => {
      const sanitizedImgs = (Array.isArray(ci.images) ? ci.images : [])
        .map((img) => {
          if (!img) return null;
          const url = typeof img === 'string' ? img.trim() : String(img.url || '').trim();
          if (!url) return null;
          return { url, mediaType: (typeof img === 'object' && img.mediaType) || 'image' };
        })
        .filter(Boolean);

      const mc = ci.metalColorId && typeof ci.metalColorId === 'object'
        ? {
            _id: ci.metalColorId._id ? String(ci.metalColorId._id) : undefined,
            name: ci.metalColorId.name || '',
            colorCode: ci.metalColorId.colorCode || '',
            ...(ci.metalColorId.colorCodeEnd ? { colorCodeEnd: ci.metalColorId.colorCodeEnd } : {}),
          }
        : ci.metalColorId || null;

      const rawVtoCat = ci.vto?.vtoCategory;
      const vtoMaster = rawVtoCat && rawVtoCat !== 'none' ? vtoMap[rawVtoCat] : null;
      const vtoImageUrl = typeof ci.vto?.vtoImage === 'string'
        ? ci.vto.vtoImage.trim()
        : String(ci.vto?.vtoImage?.url || '').trim();
      const hasVto = Boolean(vtoImageUrl && vtoMaster?.lightImage?.url);

      const entry = {
        status: ci.status || 'active',
        metalColorId: mc,
        images: sanitizedImgs,
      };
      if (ci.variantIcon?.url) entry.variantIcon = { url: ci.variantIcon.url };
      if (hasVto) {
        entry.vto = {
          vtoImage: { url: vtoImageUrl },
          ...(ci.vto.vtoConfig && typeof ci.vto.vtoConfig === 'object'
            ? { vtoConfig: ci.vto.vtoConfig }
            : {}),
          vtoCategory: {
            name: rawVtoCat,
            lightImage: { url: vtoMaster.lightImage.url },
            ...(vtoMaster.darkImage?.url ? { darkImage: { url: vtoMaster.darkImage.url } } : {}),
          },
        };
      }
      return entry;
    });
  const hasColorImages = colorImages.some((ci) => Array.isArray(ci?.images) && ci.images.length > 0);
  const images = hasColorImages ? undefined : extractProductImages(p);
  const image = hasColorImages ? undefined : (images?.[0] || '');
  const rawMetalColors = extractMetalColors(p);
  const metalColors = rawMetalColors.map((c) => {
    const item = {
      _id: c._id || c.id ? String(c._id || c.id) : undefined,
      name: c.name || '',
      colorCode: c.colorCode || c.hex || '',
    };
    if (c.colorCodeEnd) item.colorCodeEnd = c.colorCodeEnd;
    return item;
  }).filter((c) => c.name);

  // Derive metalPurityIds from variants when migrated product has empty root metalPurityIds
  const effectiveMetalPurityIds = (Array.isArray(p.metalPurityIds) && p.metalPurityIds.length > 0)
    ? p.metalPurityIds.map(leanRefItem)
    : (() => {
        const seen = new Set();
        const derived = [];
        for (const v of (Array.isArray(p.variants) ? p.variants : [])) {
          const mp = v?.metalPurityId;
          if (!mp) continue;
          const key = String(mp._id || mp.id || mp);
          if (key && !seen.has(key)) {
            seen.add(key);
            derived.push(leanRefItem(mp));
          }
        }
        return derived;
      })();

  const centerDiamondRows = leanStoneRows(p.centerDiamondRows);
  const colorStoneRows = leanStoneRows(p.colorStoneRows);
  const sideDiamondRows = leanStoneRows(p.sideDiamondRows);
  const sideColorStoneRows = leanStoneRows(p.sideColorStoneRows);

  const variants = mapStorefrontVariants(
    p,
    metalColors,
    options.selectedAttributes?.metalColor || ''
  );

  const isColorStone =
    p.stoneConfigType === 'colorStone' ||
    colorStoneRows.length > 0 ||
    variants.some((v) => Number(v.colorStoneWeight || 0) > 0 || Number(v.colorStoneCost || 0) > 0);
  const hasSideColorStone =
    p.sideStoneConfigType === 'sideColorStone' ||
    p.sideStoneConfigType === 'both' ||
    sideColorStoneRows.length > 0 ||
    variants.some((v) => Number(v.sideColorStoneWeight || 0) > 0 || Number(v.sideColorStoneCost || 0) > 0);
  const isCenterDriven = isColorStone
    ? true
    : (Array.isArray(p.centerDiamondRows) && p.centerDiamondRows.length === 0)
      ? false
      : (centerDiamondRows.length > 0 ||
         variants.some((v) => Number(v.centerDiamondWeight) > 0 && Number(v.centerDiamondCost || 0) > 0));

  const puritySet = new Set();
  const caratSet = new Set();
  const qualitySet = new Set();
  let detectedDiamondType = 'Lab Grown Diamond';

  for (const v of variants) {
    if (v.metalPurity) puritySet.add(v.metalPurity);
    const ct = isCenterDriven
      ? Number(v.centerDiamondWeight || v.colorStoneWeight || v.caratWeight || 0)
      : Number(v.centerDiamondWeight || v.colorStoneWeight || 0);
    if (ct > 0) caratSet.add(ct);
    const q = [v.diamondColor || '', v.diamondClarity || ''].filter(Boolean).join(' · ');
    if (q) qualitySet.add(q);
    if (v.diamondType) detectedDiamondType = v.diamondType;
  }

  for (const mp of effectiveMetalPurityIds) {
    const mpName = typeof mp === 'object' ? mp?.name : mp;
    if (mpName && typeof mpName === 'string' && !/^[a-f0-9]{24}$/i.test(mpName)) {
      puritySet.add(mpName);
    }
  }

  const variantOptions = {
    purities: Array.from(puritySet),
    carats: Array.from(caratSet).sort((a, b) => a - b),
    qualities: Array.from(qualitySet),
    diamondType: detectedDiamondType,
    isCenterDriven,
    hasColorStone: isColorStone,
    hasSideColorStone,
  };

  const rawDynamic = buildDynamicOptions(p, metalColors, effectiveMetalPurityIds);
  const dynamicOptions = {
    ...rawDynamic,
    diamondTypes: (rawDynamic.diamondTypes || []).map(leanRefItem),
    diamondShapes: (rawDynamic.diamondShapes || []).map(leanRefItem),
    diamondClarities: (rawDynamic.diamondClarities || []).map(leanRefItem),
    diamondColors: (rawDynamic.diamondColors || []).map(leanRefItem),
    metalPurities: (rawDynamic.metalPurities || []).map(leanRefItem),
    combinedQualities: (rawDynamic.combinedQualities || []).map((q) => ({
      diamondColor: leanRefItem(q.diamondColor),
      diamondClarity: leanRefItem(q.diamondClarity),
      label: q.label,
    })),
  };
  const diamondPresent = computeDiamondPresent(p);

  let responseVariants = variants;
  if (!options.includeAllVariants && variants.length > 0) {
    const matched = pickStorefrontVariant(variants, options.selectedAttributes);
    responseVariants = matched ? [matched] : [];
  }

  const categoryIds = (Array.isArray(p.categoryIds) ? p.categoryIds : []).map((cat) => {
    if (!cat || typeof cat !== 'object') return cat;
    const out = { _id: cat._id, name: cat.name, slug: cat.slug };
    if (cat.sizingConfig) out.sizingConfig = cat.sizingConfig;
    return out;
  });

  const cleanSeo = p.seo && (p.seo.metaTitle || p.seo.metaDescription || p.seo.keywords)
    ? {
        ...(p.seo.metaTitle ? { metaTitle: p.seo.metaTitle } : {}),
        ...(p.seo.metaDescription ? { metaDescription: p.seo.metaDescription } : {}),
        ...(p.seo.keywords ? { keywords: p.seo.keywords } : {}),
      }
    : undefined;

  const hasOrnateData =
    Boolean(p.isOrnate) &&
    Boolean(
      p.ornate?.tagNo ||
        p.ornate?.barcode ||
        p.ornate?.itemCode ||
        (Array.isArray(p.ornate?.ornateImages) && p.ornate.ornateImages.length > 0)
    );

  const leanReviews = (Array.isArray(p.reviews) ? p.reviews : []).map((rev) => ({
    _id: rev._id,
    customer: { name: rev.customer?.name || '' },
    review: {
      rating: rev.review?.rating,
      ...(rev.review?.title ? { title: rev.review.title } : {}),
      ...(rev.review?.comment ? { comment: rev.review.comment } : {}),
      ...(rev.review?.reviewDate ? { reviewDate: rev.review.reviewDate } : {}),
    },
    ...(rev.image?.url ? { image: { url: rev.image.url } } : {}),
  }));

  return {
    _id: p._id,
    ...(images ? { images } : {}),
    ...(image ? { image } : {}),
    metalColors,
    basicInfo: {
      title,
      slug,
      sku,
      description,
      gender,
    },
    productType: p.productType || 'gold',
    isOrnate: Boolean(p.isOrnate),
    diamondPresent,
    categoryIds,
    menuItemIds: (Array.isArray(p.menuItemIds) ? p.menuItemIds : [])
      .map((mId) => String(mId?._id || mId))
      .filter(Boolean),
    metalPurityIds: effectiveMetalPurityIds,
    colorImages,
    sizes: Array.isArray(p.sizeIds) && p.sizeIds.length > 0 && typeof p.sizeIds[0] === 'object'
      ? p.sizeIds.map((s) => ({
          _id: String(s._id || s.id),
          name: s.name,
          ...(s.sizeType ? { sizeType: s.sizeType } : {}),
        }))
      : (Array.isArray(p.sizeIds) ? p.sizeIds : []),
    pricing: {
      salePrice,
      mrp,
      calculatedPrice: Number(p.pricing?.calculatedPrice || salePrice || 0),
      gstPercentage: Number(p.pricing?.gstPercentage ?? 3),
      ...(p.pricing?.rate !== undefined || p.rate !== undefined ? { rate: Number(p.pricing?.rate ?? p.rate ?? 0) } : {}),
      ...(p.pricing?.baseLabourCharge !== undefined ? { baseLabourCharge: Number(p.pricing.baseLabourCharge) } : {}),
      ...(p.pricing?.certificateCharge !== undefined ? { certificateCharge: Number(p.pricing.certificateCharge) } : {}),
      minPrice,
      maxPrice,
    },
    ...(p.carat !== undefined ? { carat: p.carat } : {}),
    ...(p.rate !== undefined || p.pricing?.rate !== undefined ? { rate: Number(p.rate ?? p.pricing?.rate ?? 0) } : {}),
    ...(p.typeId ? { typeId: leanRefItem(p.typeId) } : {}),
    ...(p.shapeId ? { shapeId: leanRefItem(p.shapeId) } : {}),
    ...(p.colorId ? { colorId: leanRefItem(p.colorId) } : {}),
    ...(p.clarityId ? { clarityId: leanRefItem(p.clarityId) } : {}),
    specifications: {
      metalWeight: Number(p.specifications?.metalWeight || 0),
    },
    productSpecifications: Array.isArray(p.productSpecifications) ? p.productSpecifications : [],
    descriptionSections: Array.isArray(p.descriptionSections) ? p.descriptionSections : [],
    stoneConfigType: p.stoneConfigType || 'centerDiamond',
    colorStoneRows,
    centerDiamondRows,
    sideStoneConfigType: p.sideStoneConfigType || 'sideDiamond',
    sideColorStoneRows,
    sideDiamondRows,
    variantOptions,
    dynamicOptions,
    variants: responseVariants,
    demoMetrics: {
      soldCount: Number(p.demoMetrics?.soldCount ?? 0),
      reviewCount: Number(p.demoMetrics?.reviewCount ?? 0),
    },
    certificateImage: p.certificateImage?.url ? { url: p.certificateImage.url } : null,
    inWishlist: Boolean(p.inWishlist),
    sizeChart: p.sizeChart?.url
      ? {
          url: p.sizeChart.url,
          categoryName: p.sizeChart.categoryName || '',
          isPdf: Boolean(p.sizeChart.isPdf),
        }
      : null,
    stockStatus: p.stockStatus || 'In Stock',
    reviews: leanReviews,
    ...(cleanSeo ? { seo: cleanSeo } : {}),
    ...(hasOrnateData
      ? {
          ornate: {
            ...(p.ornate.tagNo ? { tagNo: p.ornate.tagNo } : {}),
            ...(p.ornate.barcode ? { barcode: p.ornate.barcode } : {}),
            ...(p.ornate.itemCode ? { itemCode: p.ornate.itemCode } : {}),
            ...(Array.isArray(p.ornate.ornateImages) && p.ornate.ornateImages.length > 0
              ? {
                  ornateImages: p.ornate.ornateImages
                    .map((img) => {
                      const u = typeof img === 'string' ? img : img?.url;
                      return u ? { url: u, mediaType: img?.mediaType || 'image' } : null;
                    })
                    .filter(Boolean),
                }
              : {}),
          },
        }
      : {}),
  };
};

// ------------------------------- format lookup product ----------------------------
const formatLookupProduct = (p) => {
  if (!p) return null;
  withColorStatuses(p);

  const title = p.basicInfo?.title || p.title || p.name || 'Untitled product';
  const sku = p.basicInfo?.sku || '';
  const effectivePrice = Number(p.pricing?.salePrice || p.pricing?.mrp || p.cataloguePrice || 0);

  // Extract 1st photo from colorImages (first valid image that is not a video)
  let firstPhoto = '';
  if (Array.isArray(p.colorImages)) {
    for (const color of p.colorImages) {
      if (Array.isArray(color.images)) {
        for (const img of color.images) {
          const u = typeof img === 'string' ? img : img?.url;
          const mediaType = typeof img === 'object' ? img?.mediaType : '';
          if (u && typeof u === 'string' && u.trim() && mediaType !== 'video') {
            firstPhoto = u.trim();
            break;
          }
        }
      }
      if (firstPhoto) break;
    }
  }

  // Fallback to p.images, p.ornate.ornateImages, or p.image if colorImages has no photo
  if (!firstPhoto && Array.isArray(p.images)) {
    for (const img of p.images) {
      const u = typeof img === 'string' ? img : img?.url;
      if (u && typeof u === 'string' && u.trim() && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(u)) {
        firstPhoto = u.trim();
        break;
      }
    }
  }

  if (!firstPhoto && Array.isArray(p.ornate?.ornateImages)) {
    for (const img of p.ornate.ornateImages) {
      const u = typeof img === 'string' ? img : img?.url;
      if (u && typeof u === 'string' && u.trim() && !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(u)) {
        firstPhoto = u.trim();
        break;
      }
    }
  }

  if (!firstPhoto && p.image) {
    const u = typeof p.image === 'string' ? p.image : p.image?.url;
    if (u && typeof u === 'string' && u.trim()) {
      firstPhoto = u.trim();
    }
  }

  // Format colorImages keeping only the 1st image photo for each color
  const formattedColorImages = Array.isArray(p.colorImages)
    ? p.colorImages
        .map((ci) => {
          if (!ci) return null;
          const validImgs = (ci.images || [])
            .filter((img) => img && (typeof img === 'string' || img?.mediaType !== 'video'))
            .map((img) => (typeof img === 'string' ? img : img?.url))
            .filter(Boolean);
          const photo = validImgs[0] || '';
          return {
            status: ci.status || 'active',
            metalColorId: ci.metalColorId || null,
            firstPhoto: photo,
            images: photo ? [{ url: photo, mediaType: 'image' }] : [],
          };
        })
        .filter(Boolean)
    : [];

  const resolvedCategory =
    Array.isArray(p.categoryIds) && p.categoryIds.length > 0 ? p.categoryIds : [];

  return {
    _id: p._id,
    title,
    sku,
    price: effectivePrice,
    basicInfo: p.basicInfo || {},
    pricing: String(p.productType || '').toLowerCase() === 'gold' && p.pricing
      ? { ...p.pricing, mrp: p.pricing.salePrice || effectivePrice }
      : (p.pricing || {}),
    categoryIds: resolvedCategory,
    status: p.status || 'draft',
    colorImages: formattedColorImages,
    firstPhoto,
    thumbnail: firstPhoto,
    productType: p.productType || '',
    isOrnate: Boolean(p.isOrnate),
    ornate: p.ornate || {},
  };
};

// ------------------------------- build product search filter ----------------------------
const buildProductSearchFilter = (search) => {
  if (!search || !String(search).trim()) return null;
  const safeTerm = String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const searchRegex = new RegExp(safeTerm, 'i');
  return [
    { 'basicInfo.title': searchRegex },
    { 'basicInfo.sku': searchRegex },
    { 'basicInfo.slug': searchRegex },
    { 'basicInfo.description': searchRegex },
    { productType: searchRegex },
    { 'ornate.tagNo': searchRegex },
    { 'ornate.barcode': searchRegex },
    { 'ornate.itemCode': searchRegex },
    { 'ornate.groupName': searchRegex },
    { 'ornate.customGroupName': searchRegex },
  ];
};

// ------------------------------- build product type filter ----------------------------
const buildProductTypeFilter = (productType, isOrnateSpecified = false) => {
  if (!productType) return null;
  const pt = String(productType).toLowerCase();
  if (pt === 'all') return null;
  if (pt === 'gold') {
    return { productType: 'gold' };
  }
  if (pt === 'silver') {
    return isOrnateSpecified
      ? { productType: 'silver' }
      : { productType: 'silver', isOrnate: { $ne: true } };
  }
  return { productType: pt };
};

// ------------------------------- build lookup product type filter ----------------------------
const buildLookupProductTypeFilter = (productType, isOrnateSpecified = false) => {
  if (!productType || productType === 'all') return null;
  const pt = String(productType).toLowerCase();
  if (pt === 'gold') {
    return { productType: 'gold' };
  }
  if (pt === 'silver') {
    return isOrnateSpecified
      ? { productType: 'silver' }
      : { productType: 'silver', isOrnate: { $ne: true } };
  }
  if (pt === 'ornate') {
    return { isOrnate: true };
  }
  return { productType: pt };
};

// ------------------------------- get effective price expression ----------------------------
const getEffectivePriceExpression = () => {
  return ['pricing.salePrice', 'pricing.mrp'].reduceRight(
    (fallback, field) => ({ $cond: [{ $gt: [`$${field}`, 0] }, `$${field}`, fallback] }),
    null
  );
};

// ------------------------------- parse price range tokens ----------------------------
const parsePriceRangeTokens = (rawRanges) => {
  if (!rawRanges) return [];
  const tokens = (Array.isArray(rawRanges) ? rawRanges : String(rawRanges).split(','))
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  const parsed = [];
  for (const token of tokens) {
    const parts = token.split('-');
    if (parts.length !== 2) {
      throw new ApiError(400, `Invalid price range format: "${token}"`);
    }
    const min = parts[0] === '' ? null : Number(parts[0]);
    const max = parts[1] === '' ? null : Number(parts[1]);

    if (min !== null && (!Number.isFinite(min) || min < 0)) {
      throw new ApiError(400, 'Price must be a non-negative number');
    }
    if (max !== null && (!Number.isFinite(max) || max < 0)) {
      throw new ApiError(400, 'Price must be a non-negative number');
    }
    if (min === null && max === null) continue;
    if (min !== null && max !== null && min > max) {
      throw new ApiError(400, 'Maximum price must be greater than minimum price');
    }
    parsed.push({ min, max });
  }
  return parsed;
};

// ------------------------------- build price range conditions ----------------------------
const buildPriceRangeConditions = (queryParams, effectivePrice) => {
  const priceConditions = [];
  for (const [parameter, operator] of [['minPrice', '$gte'], ['maxPrice', '$lte']]) {
    if (queryParams[parameter] !== undefined && queryParams[parameter] !== '') {
      const value = Number(queryParams[parameter]);
      if (!Number.isFinite(value) || value < 0) {
        throw new ApiError(400, 'Price must be a non-negative number');
      }
      priceConditions.push({ [operator]: [effectivePrice, value] });
    }
  }

  if (queryParams.minPrice && queryParams.maxPrice && Number(queryParams.minPrice) > Number(queryParams.maxPrice)) {
    throw new ApiError(400, 'Maximum price must be greater than minimum price');
  }

  const presetRanges = parsePriceRangeTokens(queryParams.priceRanges || queryParams.priceRange);
  if (presetRanges.length > 0) {
    const rangeExprs = presetRanges.map(({ min, max }) => {
      const bounds = [];
      if (min !== null) bounds.push({ $gte: [effectivePrice, min] });
      if (max !== null) bounds.push({ $lte: [effectivePrice, max] });
      return bounds.length === 1 ? bounds[0] : { $and: bounds };
    });
    priceConditions.push(rangeExprs.length === 1 ? rangeExprs[0] : { $or: rangeExprs });
  }

  return priceConditions;
};

// ------------------------------- get product populate options ----------------------------
const getProductPopulateOptions = () => {
  return [
    { path: 'categoryIds', select: 'name slug sizeChart sizingConfig' },
    { path: 'sizeIds', select: 'name _id sizeType' },
    { path: 'metalColorIds', select: 'name colorCode colorCodeEnd' },
    { path: 'metalPurityIds', select: 'name karat metalType' },
    { path: 'gemstoneTypeIds', select: 'name slug image swatchImage' },
    { path: 'gemstoneShapeIds', select: 'name code image iconSvg' },
    { path: 'typeId', select: 'name image' },
    { path: 'shapeId', select: 'name image' },
    { path: 'colorId', select: 'name' },
    { path: 'clarityId', select: 'name' },
    { path: 'colorImages.metalColorId', select: 'name colorCode colorCodeEnd' },
    { path: 'variants.metalColorId', select: 'name colorCode colorCodeEnd' },
    { path: 'variants.metalPurityId', select: 'name karat metalType' },
    { path: 'variants.diamondTypeId', select: 'name image' },
    { path: 'variants.diamondShapeId', select: 'name image' },
    { path: 'variants.diamondColorId', select: 'name' },
    { path: 'variants.diamondClarityId', select: 'name' },
    { path: 'centerDiamondRows.diamondTypeId', select: 'name _id image' },
    { path: 'centerDiamondRows.diamondShapeId', select: 'name _id image' },
    { path: 'centerDiamondRows.diamondColorId', select: 'name _id' },
    { path: 'centerDiamondRows.diamondClarityId', select: 'name _id' },
    { path: 'sideDiamondRows.diamondTypeId', select: 'name _id image' },
    { path: 'sideDiamondRows.diamondShapeId', select: 'name _id image' },
    { path: 'sideDiamondRows.diamondColorId', select: 'name _id' },
    { path: 'sideDiamondRows.diamondClarityId', select: 'name _id' },
    { path: 'colorStoneRows.diamondTypeId', select: 'name _id image' },
    { path: 'colorStoneRows.diamondShapeId', select: 'name _id image' },
    { path: 'sideColorStoneRows.diamondTypeId', select: 'name _id image' },
    { path: 'sideColorStoneRows.diamondShapeId', select: 'name _id image' },
  ];
};

// ------------------------------- format size chart ----------------------------
const formatSizeChart = (chart, categoryName = '') => {
  const url = String(chart?.url || '').trim();
  if (!url) return null;

  return {
    url,
    key: chart.key || '',
    categoryName: categoryName || 'Jewelry',
    isPdf: /\.pdf($|\?)/i.test(url),
  };
};

// ------------------------------- extract size chart ----------------------------
const extractSizeChart = async (product) => {
  if (!product) return null;
  const Category = require('../category/category.model');
  const categories = Array.isArray(product.categoryIds) ? product.categoryIds : [];

  for (const cat of categories) {
    if (cat?.sizeChart?.url) {
      return formatSizeChart(cat.sizeChart, cat.name);
    }
  }

  // Fallback: check raw unpopulated category ObjectIds
  const rawIds = categories
    .map((c) => (c && typeof c === 'object' ? c._id : c))
    .filter((id) => mongoose.Types.ObjectId.isValid(id));

  if (rawIds.length > 0) {
    const foundCat = await Category.findOne({
      _id: { $in: rawIds },
      'sizeChart.url': { $exists: true, $nin: ['', null] },
    }).select('name sizeChart').lean();

    if (foundCat?.sizeChart?.url) {
      return formatSizeChart(foundCat.sizeChart, foundCat.name);
    }
  }

  return null;
};

// ------------------------------- normalize color stone rows ----------------------------
const normalizeColorStoneRows = (rows, label, includePieces = false) => {
  if (!Array.isArray(rows)) return rows;
  return rows
    .map((r) => {
      const diamondTypeId = r.diamondTypeId?._id || r.diamondTypeId;
      const caratWeight = Number(r.caratWeight || 0);
      if (caratWeight > 0 && !diamondTypeId) {
        throw new ApiError(400, `Select diamond type for every ${label}`);
      }
      const normalized = {
        diamondTypeId,
        diamondShapeId: r.diamondShapeId?._id || r.diamondShapeId,
        caratWeight,
        pricePerCarat: Number(r.pricePerCarat || 3000),
      };
      if (includePieces) {
        normalized.pieces = Number(r.pieces || 0);
      }
      return normalized;
    })
    .filter((r) => r.diamondTypeId && r.caratWeight > 0);
};

// ------------------------------- normalize stone configuration ----------------------------
const normalizeStoneConfig = (data) => {
  if (!data) return data;

  const arrayFields = ['colorStoneRows', 'sideColorStoneRows', 'centerDiamondRows', 'sideDiamondRows'];
  for (const field of arrayFields) {
    if (typeof data[field] === 'string') {
      data[field] = parseJsonArray(data[field]);
    }
  }

  if (Array.isArray(data.colorStoneRows)) {
    data.colorStoneRows = normalizeColorStoneRows(data.colorStoneRows, 'color stone row', false);
  }
  if (Array.isArray(data.sideColorStoneRows)) {
    data.sideColorStoneRows = normalizeColorStoneRows(data.sideColorStoneRows, 'side color stone row', true);
  }

  if (data.stoneConfigType === 'colorStone') {
    data.centerDiamondRows = [];
  } else if (data.stoneConfigType === 'centerDiamond') {
    data.colorStoneRows = [];
  }

  const hasSideDia = Array.isArray(data.sideDiamondRows) && data.sideDiamondRows.length > 0;
  const hasSideCs = Array.isArray(data.sideColorStoneRows) && data.sideColorStoneRows.length > 0;

  if (!hasSideDia) data.sideDiamondRows = [];
  if (!hasSideCs) data.sideColorStoneRows = [];

  if (hasSideDia && hasSideCs) data.sideStoneConfigType = 'both';
  else if (hasSideCs) data.sideStoneConfigType = 'sideColorStone';
  else if (hasSideDia) data.sideStoneConfigType = 'sideDiamond';
  else data.sideStoneConfigType = data.sideStoneConfigType || 'none';

  if (Array.isArray(data.variants)) {
    data.variants.forEach((v) => {
      if (data.stoneConfigType === 'centerDiamond') {
        v.colorStoneCost = 0;
        v.colorStoneWeight = 0;
        v.colorStoneRate = 0;
      } else if (data.stoneConfigType === 'colorStone') {
        v.centerDiamondCost = 0;
        v.centerDiamondWeight = 0;
        v.centerDiamondRate = 0;
      }
      if (!hasSideCs) {
        v.sideColorStoneCost = 0;
        v.sideColorStoneWeight = 0;
        v.sideColorStoneRate = 0;
      }
    });
  }

  return data;
};

// ------------------------------- enforce fixed color stone rates ----------------------------
const enforceFixedColorStoneRates = (productObj, ratePerCarat = 3000) => {
  if (!productObj) return productObj;
  if (Array.isArray(productObj.colorStoneRows) && productObj.colorStoneRows.length > 0) {
    productObj.colorStoneRows = productObj.colorStoneRows.map((r) => ({ ...r, pricePerCarat: ratePerCarat }));
  }
  if (Array.isArray(productObj.sideColorStoneRows) && productObj.sideColorStoneRows.length > 0) {
    productObj.sideColorStoneRows = productObj.sideColorStoneRows.map((r) => ({ ...r, pricePerCarat: ratePerCarat }));
  }
  return productObj;
};

// ------------------------------- shared formatting / update helpers ----------------------------
const isTruthyFlag = (val) => val === 'true' || val === true;

const enrichProductWithGroupMeta = (rawItem, groupMetaByRepId) => {
  const item = { ...rawItem };
  const group = groupMetaByRepId?.get(String(item._id));
  if (group) {
    item.isGroup = true;
    item.groupCode = group.groupCode;
    item.groupName = group.groupName;
    if (item.basicInfo) {
      item.basicInfo = { ...item.basicInfo, title: group.groupName || item.basicInfo?.title };
    }
    item.memberProductIds = group.productIds;
    item.variantCount = group.productIds ? group.productIds.length : 1;
  }
  return item;
};

const mergeDemoMetrics = (incomingMetrics, existingMetrics) => {
  if (!incomingMetrics) return existingMetrics;
  const existingDemo = existingMetrics || {};
  const parsedSold = Number(incomingMetrics.soldCount);
  const parsedReview = Number(incomingMetrics.reviewCount);
  const parsedRating = Number(incomingMetrics.rating);

  return {
    soldCount: !isNaN(parsedSold) && parsedSold >= 0 ? parsedSold : (existingDemo.soldCount ?? 0),
    reviewCount: !isNaN(parsedReview) && parsedReview >= 0 ? parsedReview : (existingDemo.reviewCount ?? 0),
    ...(incomingMetrics.rating !== undefined || existingDemo.rating !== undefined
      ? { rating: !isNaN(parsedRating) ? parsedRating : (existingDemo.rating ?? 5) }
      : {}),
  };
};

const resolveUpdateSlugs = (data, existing) => {
  const isOrnate = Boolean(data.isOrnate ?? existing.isOrnate);
  if (isOrnate) {
    const title = data.basicInfo?.title ?? existing.basicInfo?.title;
    const barcode = data.ornate?.barcode ?? existing.ornate?.barcode;
    const existingSlug = existing.basicInfo?.slug;
    const titleChanged = data.basicInfo?.title && data.basicInfo.title !== existing.basicInfo?.title;
    const incomingBarcode = data.ornate?.barcode;
    const barcodeChanged = incomingBarcode && incomingBarcode !== existing.ornate?.barcode;
    const needsSlug = !existingSlug || titleChanged || barcodeChanged;

    if (title && needsSlug) {
      const fallbackId = data.basicInfo?.sku ?? existing.basicInfo?.sku ?? '';
      const slugBase = barcode ? `${title}-${barcode}` : (fallbackId ? `${title}-${fallbackId}` : title);
      const newSlug = slugifyText(slugBase);
      if (data.basicInfo) {
        data.basicInfo.slug = newSlug;
      } else {
        data['basicInfo.slug'] = newSlug;
      }
    }
  }

  if (data.basicInfo && !data.basicInfo.slug) {
    if (existing.basicInfo?.slug) {
      data.basicInfo.slug = existing.basicInfo.slug;
    } else {
      const titleForSlug = data.basicInfo.title || existing.basicInfo?.title;
      if (titleForSlug) {
        data.basicInfo.slug = slugifyText(titleForSlug);
      }
    }
  }
};

// ------------------------------- authoritative server-side pricing ----------------------------
const PRICING_POPULATE_PATHS = new Set([
  'categoryIds',
  'sizeIds',
  'metalColorIds',
  'metalPurityIds',
  'typeId',
  'shapeId',
  'colorId',
  'clarityId',
  'variants.metalColorId',
  'variants.metalPurityId',
  'variants.diamondTypeId',
  'variants.diamondShapeId',
  'variants.diamondColorId',
  'variants.diamondClarityId',
  'sideDiamondRows.diamondColorId',
  'sideDiamondRows.diamondClarityId',
  'colorStoneRows.diamondShapeId',
]);

const getPricingPopulateOptions = () =>
  getProductPopulateOptions().filter((opt) => PRICING_POPULATE_PATHS.has(opt.path));

const firstPositivePrice = (...values) => {
  for (const val of values) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
};

const roundCurrency = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num) || num === 0) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
};

const roundWeightValue = (val) => {
  const num = Number(val);
  if (!Number.isFinite(num) || num === 0) return 0;
  return Math.round((num + Number.EPSILON) * 1000) / 1000;
};

const parseSizeNumeric = (rawSize) => {
  const str = String(rawSize || '').trim();
  if (!str) return NaN;
  const hyphenDecimalMatch = str.match(/^(\d)-(\d)(?!\d)/);
  if (hyphenDecimalMatch) {
    return parseFloat(`${hyphenDecimalMatch[1]}.${hyphenDecimalMatch[2]}`);
  }
  const match = str.match(/(\d+(?:\.\d+)?)/);
  return match ? parseFloat(match[1]) : parseFloat(str);
};

const collectProductSizingRules = (source) => {
  if (!source || typeof source !== 'object') return [];
  if (Array.isArray(source)) return source.flatMap(collectProductSizingRules);
  if (source.categoryIds || source.category) {
    return [
      ...collectProductSizingRules(source.categoryIds),
      ...collectProductSizingRules(source.category),
    ];
  }
  if (source.sizingConfig !== undefined) {
    if (Array.isArray(source.sizingConfig)) {
      return source.sizingConfig.filter((r) => r && typeof r === 'object');
    }
    if (source.sizingConfig && typeof source.sizingConfig === 'object') {
      return [source.sizingConfig];
    }
    return [];
  }
  if (source.isScalable !== undefined || source.baseSize !== undefined) {
    return [source];
  }
  return [];
};

const extractProductSizingConfig = (product, selectedSize = null, sizeList = []) => {
  const rules = collectProductSizingRules(product);
  if (rules.length === 0) return null;

  let targetType = '';
  if (selectedSize && typeof selectedSize === 'object' && selectedSize.sizeType) {
    targetType = String(selectedSize.sizeType).trim().toLowerCase();
  } else {
    const candidates = [
      ...(Array.isArray(sizeList) ? sizeList : []),
      ...(Array.isArray(product?.sizeIds) ? product.sizeIds : []),
    ];
    if (selectedSize) {
      const targetKey = String(
        typeof selectedSize === 'object'
          ? selectedSize._id || selectedSize.id || selectedSize.name || ''
          : selectedSize
      );
      const matched = candidates.find(
        (s) => s && typeof s === 'object' && String(s._id || s.id || s.name || '') === targetKey
      );
      if (matched?.sizeType) targetType = String(matched.sizeType).trim().toLowerCase();
    }
    if (!targetType) {
      const firstTyped = candidates.find((s) => s && typeof s === 'object' && s.sizeType);
      if (firstTyped?.sizeType) targetType = String(firstTyped.sizeType).trim().toLowerCase();
    }
  }

  if (targetType) {
    const matched = rules.find(
      (r) => String(r?.sizeType || '').trim().toLowerCase() === targetType
    );
    if (matched) return matched;
  }

  return rules.find((r) => Boolean(r?.isScalable)) || rules[0];
};

const calculateSizeAdjustedMetalWeight = ({
  baseMetalWeight = 0,
  selectedSize = '',
  sizeList = [],
  product = null,
}) => {
  const baseWeightNum = Number(baseMetalWeight) || 0;
  if (baseWeightNum <= 0 || !selectedSize) return baseWeightNum;

  const sizing = extractProductSizingConfig(product, selectedSize, sizeList);
  if (!sizing?.isScalable) return baseWeightNum;

  let sizeNameStr = '';
  if (typeof selectedSize === 'object' && selectedSize?.name) {
    sizeNameStr = selectedSize.name;
  } else if (Array.isArray(sizeList) && sizeList.length > 0) {
    const matched = sizeList.find(
      (s) => String(s?._id || s?.id || s?.name || s) === String(selectedSize)
    );
    sizeNameStr = matched ? matched.name || String(matched) : String(selectedSize);
  } else {
    sizeNameStr = String(selectedSize);
  }

  const sizeNum = parseSizeNumeric(sizeNameStr);
  const baseSize = Number(sizing.baseSize);
  const stepSize = Number(sizing.stepSize) || 1;
  const pctPerStep = Number(sizing.percentPerStep) || 0;

  if (!Number.isFinite(sizeNum) || !Number.isFinite(baseSize) || pctPerStep <= 0) {
    return baseWeightNum;
  }

  const stepsDiff = (sizeNum - baseSize) / stepSize;
  const factor = Math.max(0.4, 1 + (stepsDiff * pctPerStep) / 100);
  return roundWeightValue(baseWeightNum * factor);
};

const resolveSelectedProductVariant = (product, { selectedAttributes = null } = {}) => {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (variants.length === 0) return null;

  const attrs = selectedAttributes && typeof selectedAttributes === 'object' ? selectedAttributes : {};
  if (Object.keys(attrs).length === 0) {
    return variants[0];
  }

  let matched = pickStorefrontVariant(variants, attrs);
  if (!matched && attrs.caratWeight !== undefined && attrs.caratWeight !== '' && attrs.caratWeight !== null) {
    const withoutCarat = { ...attrs };
    delete withoutCarat.caratWeight;
    matched = pickStorefrontVariant(variants, withoutCarat);
  }
  if (!matched && (attrs.metalPurity || attrs.metalColor)) {
    matched = pickStorefrontVariant(variants, {
      metalPurity: attrs.metalPurity,
      metalColor: attrs.metalColor,
    });
  }
  return matched || variants[0];
};

const resolveAuthoritativeProductPrice = (
  product,
  { selectedAttributes = null, selectedSize = '' } = {}
) => {
  if (!product) {
    return { unitPrice: 0, variant: null, sku: '' };
  }

  const pType = String(product.productType || '').toLowerCase();
  const isFixedPrice = Boolean(product.isOrnate) || pType === 'silver' || pType === 'diamond';
  const variants = Array.isArray(product.variants) ? product.variants : [];

  if (isFixedPrice || variants.length === 0) {
    const fixedPrice =
      pType === 'diamond'
        ? firstPositivePrice(
            product.pricing?.salePrice,
            product.price,
            product.pricing?.mrp,
            product.pricing?.calculatedPrice
          )
        : firstPositivePrice(
            product.pricing?.salePrice,
            product.pricing?.ornatePrice,
            product.price,
            product.pricing?.mrp,
            product.pricing?.calculatedPrice
          );

    return {
      unitPrice: roundCurrency(fixedPrice),
      variant: null,
      sku: product.basicInfo?.sku || '',
    };
  }

  const variant = resolveSelectedProductVariant(product, { selectedAttributes });
  const baseFinal = firstPositivePrice(
    variant?.price,
    product.pricing?.salePrice,
    product.pricing?.mrp,
    product.pricing?.calculatedPrice,
    product.price
  );
  const resolvedSku = variant?.sku || product.basicInfo?.sku || '';

  if (baseFinal <= 0) {
    return { unitPrice: 0, variant, sku: resolvedSku };
  }

  const gstPercentage = Number(product.pricing?.gstPercentage ?? 3);
  const gstPct = gstPercentage / 100;
  const baseSubtotal = roundCurrency(baseFinal / (1 + gstPct));
  const sizeList = Array.isArray(product.sizeIds) ? product.sizeIds : [];
  const rawMetalWeight = Number(variant?.metalWeight || product.specifications?.metalWeight || 0);
  const adjMetalWeight = roundWeightValue(
    calculateSizeAdjustedMetalWeight({
      baseMetalWeight: rawMetalWeight,
      selectedSize,
      sizeList,
      product,
    })
  );
  const weightMult = rawMetalWeight > 0 ? adjMetalWeight / rawMetalWeight : 1;

  const baseLabour = Number(variant?.labourCharge || product.pricing?.baseLabourCharge || 0);
  const labourCharge = roundCurrency(baseLabour * weightMult);
  const certificateCharge = Number(product.pricing?.certificateCharge || 0);

  const isColorStone =
    product.stoneConfigType === 'colorStone' ||
    (Array.isArray(product.colorStoneRows) && product.colorStoneRows.length > 0) ||
    variants.some((v) => Number(v.colorStoneWeight || 0) > 0 || Number(v.colorStoneCost || 0) > 0);

  const normQuality = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/\s*·\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const sideRows = Array.isArray(product.sideDiamondRows) ? product.sideDiamondRows : [];
  const vColId = String(variant?.diamondColorId?._id || variant?.diamondColorId || '');
  const vClaId = String(variant?.diamondClarityId?._id || variant?.diamondClarityId || '');
  const vQ =
    selectedAttributes?.diamondQuality ||
    [extractRefIdAndName(variant?.diamondColorId).name, extractRefIdAndName(variant?.diamondClarityId).name]
      .filter(Boolean)
      .join(' · ');

  const matchedSideRow =
    sideRows.find((r) => {
      const colId = String(r?.diamondColorId?._id || r?.diamondColorId || '');
      const claId = String(r?.diamondClarityId?._id || r?.diamondClarityId || '');
      if (vColId && vClaId && colId === vColId && claId === vClaId) return true;
      const col = extractRefIdAndName(r?.diamondColorId || r?.diamondColor).name;
      const cla = extractRefIdAndName(r?.diamondClarityId || r?.diamondClarity).name;
      const rowQ = [col, cla].filter(Boolean).join(' · ');
      return Boolean(vQ && rowQ && normQuality(rowQ) === normQuality(vQ));
    }) ||
    sideRows[0] ||
    null;

  const hasSplitDiamondCosts =
    variant?.centerDiamondCost !== undefined || variant?.sideDiamondCost !== undefined;
  let diamondCost = isColorStone
    ? Number(variant?.sideDiamondCost || 0)
    : Number(
        (hasSplitDiamondCosts
          ? Number(variant?.centerDiamondCost || 0) + Number(variant?.sideDiamondCost || 0)
          : variant?.diamondCost) ||
          variant?.sideDiamondCost ||
          variant?.centerDiamondCost ||
          0
      );

  const selectedCarat = selectedAttributes?.caratWeight;
  const diamondCarat = roundWeightValue(
    isColorStone
      ? Number(variant?.sideDiamondWeight || matchedSideRow?.caratWeight || 0)
      : Number(
          Number(variant?.centerDiamondWeight || 0) + Number(variant?.sideDiamondWeight || 0) ||
            variant?.caratWeight ||
            selectedCarat ||
            matchedSideRow?.caratWeight ||
            0
        )
  );

  if (!isColorStone && !diamondCost && matchedSideRow) {
    const rate = Number(matchedSideRow.priceINR || 0);
    const wt = Number(matchedSideRow.caratWeight || diamondCarat || 0);
    if (rate > 0 && wt > 0) {
      diamondCost = roundCurrency(rate * wt);
    }
  }

  const colorStoneCost = Number(variant?.colorStoneCost || 0);
  const sideColorStoneCost = Number(variant?.sideColorStoneCost || 0);
  const totalStoneCost = isColorStone
    ? diamondCost + colorStoneCost + sideColorStoneCost
    : diamondCost + sideColorStoneCost;

  const metalRate = Number(variant?.metalRate || product.pricing?.metalRate || 0);
  const baseMetalCost = Math.max(0, baseSubtotal - (totalStoneCost + baseLabour + certificateCharge));
  const effectiveRate =
    metalRate > 0 ? metalRate : rawMetalWeight > 0 ? baseMetalCost / rawMetalWeight : 0;
  const metalCost =
    adjMetalWeight !== rawMetalWeight && effectiveRate > 0
      ? roundCurrency(adjMetalWeight * effectiveRate)
      : roundCurrency(Number(variant?.metalCost || product.ornate?.goldAmt) || baseMetalCost);

  const subtotal = roundCurrency(metalCost + totalStoneCost + labourCharge + certificateCharge);
  const gstAmount = roundCurrency(subtotal * gstPct);
  const finalPrice = roundCurrency(subtotal + gstAmount);

  return {
    unitPrice: finalPrice > 0 ? finalPrice : roundCurrency(baseFinal),
    variant,
    sku: resolvedSku,
  };
};

module.exports = {
  withColorStatuses,
  sanitizeColorImages,
  isPricingUnchanged,
  formatHomeProduct,
  formatStorefrontProduct,
  formatStorefrontProductDetail,
  formatStorefrontVariantResult,
  formatAdminListProduct,
  extractProductImages,
  extractMetalColors,
  formatColorImages,
  formatLookupProduct,
  buildProductSearchFilter,
  buildProductTypeFilter,
  buildLookupProductTypeFilter,
  getEffectivePriceExpression,
  parsePriceRangeTokens,
  buildPriceRangeConditions,
  getProductPopulateOptions,
  getPricingPopulateOptions,
  extractSizeChart,
  formatSizeChart,
  normalizeStoneConfig,
  enforceFixedColorStoneRates,
  isTruthyFlag,
  enrichProductWithGroupMeta,
  mergeDemoMetrics,
  resolveUpdateSlugs,
  roundCurrency,
  calculateSizeAdjustedMetalWeight,
  resolveSelectedProductVariant,
  resolveAuthoritativeProductPrice,
};
