/* Volume Discounts Plus: product page tier picker.
 * Picks the offer that applies to this product, renders the tier cards, and
 * keeps the product form's quantity in sync with the selected tier. The real
 * discount is applied at checkout by the app's Shopify Function; this only
 * displays it and sets the quantity.
 */
(function () {
  "use strict";

  if (window.__vdpLoaded) return;
  window.__vdpLoaded = true;

  function readJson(root, selector) {
    var el = root.querySelector(selector);
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (e) {
      return null;
    }
  }

  function isLive(offer, now) {
    if (offer.startsAt && new Date(offer.startsAt) > now) return false;
    if (offer.endsAt && new Date(offer.endsAt) <= now) return false;
    return true;
  }

  function findOffer(offers, product) {
    var now = new Date();
    var collections = product.collections || [];
    for (var i = 0; i < offers.length; i++) {
      var o = offers[i];
      if (!isLive(o, now) || !o.tiers || (!o.tiers.length && !(o.packSize > 1))) continue;
      if (o.scope === "all") return o;
      if (o.scope === "products" && o.productIds.indexOf(product.id) !== -1) return o;
      if (
        o.scope === "collections" &&
        o.collectionIds.some(function (id) {
          return collections.indexOf(id) !== -1;
        })
      ) {
        return o;
      }
    }
    return null;
  }

  // Shopify money formats: https://help.shopify.com/manual/payments/currency-formatting
  function formatMoney(cents, format) {
    cents = Math.round(cents);
    function withDelimiters(number, precision, thousands, decimal) {
      thousands = thousands === undefined ? "," : thousands;
      decimal = decimal === undefined ? "." : decimal;
      var parts = (number / 100).toFixed(precision).split(".");
      var dollars = parts[0].replace(/(\d)(?=(\d\d\d)+(?!\d))/g, "$1" + thousands);
      return dollars + (parts[1] ? decimal + parts[1] : "");
    }
    return (format || "${{amount}}").replace(/\{\{\s*(\w+)\s*\}\}/, function (_, key) {
      switch (key) {
        case "amount_no_decimals":
          return withDelimiters(cents, 0);
        case "amount_with_comma_separator":
          return withDelimiters(cents, 2, ".", ",");
        case "amount_no_decimals_with_comma_separator":
          return withDelimiters(cents, 0, ".", ",");
        case "amount_with_apostrophe_separator":
          return withDelimiters(cents, 2, "'", ".");
        case "amount_with_space_separator":
          return withDelimiters(cents, 2, " ", ",");
        default:
          return withDelimiters(cents, 2);
      }
    });
  }

  function currencySymbol(code) {
    try {
      var parts = new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).formatToParts(0);
      for (var i = 0; i < parts.length; i++) if (parts[i].type === "currency") return parts[i].value;
    } catch (e) {
      // Unknown code: fall back to the code itself.
    }
    return code;
  }

  /** Money format from the app's Settings, as a Shopify-style format string. Null = the store's own. */
  function appMoneyFormat(setting, code) {
    if (!setting || setting === "store" || !code) return null;
    var symbol = currencySymbol(code);
    switch (setting) {
      case "symbol":
        return symbol + "{{amount}}";
      case "symbol_code":
        return symbol + "{{amount}} " + code;
      case "code":
        return code + " {{amount}}";
      case "symbol_after":
        return "{{amount_with_comma_separator}} " + symbol;
      default:
        return null;
    }
  }

  function currencyRate() {
    var s = window.Shopify;
    var rate = s && s.currency && Number(s.currency.rate);
    return rate > 0 ? rate : 1;
  }

  /** Rounds a price in cents down to an ending like ".99" (same as the Function). */
  function applyPriceEnding(cents, ending) {
    if (!ending) return cents;
    var end = Math.round(Number(ending) * 100);
    var rounded = Math.floor((cents - end) / 100) * 100 + end;
    return rounded > 0 && rounded <= cents ? rounded : cents;
  }

  // Stores on Shopify's built-in discounts: Shopify works out a % discount per
  // item and rounds it down (20% of £1.99 is 39p off, so £1.60).
  var builtinRounding = false;

  /** Unit price in cents after the tier (same maths as the Function). */
  function tierUnitPrice(unit, tier) {
    if (!tier || tier.type === "none") return unit;
    if (builtinRounding && tier.type === "percentage") {
      return Math.max(0, unit - Math.floor((unit * Math.min(tier.value, 100)) / 100 + 1e-9));
    }
    var amount = tier.value * 100 * currencyRate();
    var price = unit;
    if (tier.type === "percentage") price = unit * (1 - Math.min(tier.value, 100) / 100);
    else if (tier.type === "amountOff") price = unit - amount;
    else if (tier.type === "fixedPrice") price = Math.min(unit, amount);
    return applyPriceEnding(Math.round(Math.max(0, price)), tier.rounding);
  }

  /** Total in cents for `qty` items. Unrounded % tiers apply to the line total, like checkout. */
  function tierTotal(unit, tier, qty) {
    if (tier && tier.type === "percentage" && !tier.rounding && !builtinRounding) {
      return Math.round(unit * qty * (1 - Math.min(tier.value, 100) / 100));
    }
    return tierUnitPrice(unit, tier) * qty;
  }

  /** "18 - 35 mugs", "36+ mugs". `bands` is sorted by quantity. */
  function rangeTitle(bands, i, unitName, pack) {
    var from = bands[i].minQty;
    var next = bands[i + 1] && bands[i + 1].minQty;
    var range = next === undefined ? from + "+" : next - pack <= from ? String(from) : from + " - " + (next - pack);
    var unit = (unitName || "").trim();
    // "1 item", not "1 items" (same as singular() in app/lib/offers.ts).
    if (from === 1 && next === 2 && !/(ss|us|is)$/i.test(unit)) {
      unit = /(s|x|z|ch|sh)es$/i.test(unit)
        ? unit.slice(0, -2)
        : /ies$/i.test(unit)
          ? unit.slice(0, -3) + "y"
          : unit.replace(/s$/i, "");
    }
    return unit ? range + " " + unit : range;
  }

  function discountTag(template, tier, unit, moneyFormat) {
    if (!tier || tier.type === "none" || !(tier.value > 0 || tier.type === "fixedPrice")) return "";
    var amount;
    if (tier.type === "percentage") amount = tier.value + "%";
    else if (tier.type === "amountOff") amount = formatMoney(tier.value * 100 * currencyRate(), moneyFormat);
    else {
      var pct = unit > 0 ? Math.round((1 - tierUnitPrice(unit, tier) / unit) * 100) : 0;
      if (pct <= 0) return "";
      amount = pct + "%";
    }
    return (template || "{discount} OFF").replace(/\{discount\}/g, amount);
  }

  var STYLE_VARS = {
    accentColor: "--vdp-accent",
    textColor: "--vdp-text",
    backgroundColor: "--vdp-bg",
    selectedBackgroundColor: "--vdp-bg-selected",
    badgeColor: "--vdp-badge",
    badgeTextColor: "--vdp-badge-text",
    tagColor: "--vdp-tag",
    tagTextColor: "--vdp-tag-text",
    headingColor: "--vdp-heading",
    titleColor: "--vdp-title",
    subtitleColor: "--vdp-subtitle",
    priceColor: "--vdp-price",
    compareColor: "--vdp-compare",
    borderColor: "--vdp-border",
    hoverBackgroundColor: "--vdp-bg-hover",
    hoverBorderColor: "--vdp-border-hover",
    hoverTextColor: "--vdp-text-hover",
    stockWarningColor: "--vdp-stock",
  };

  function applyStyle(root, style) {
    if (!style) return;
    Object.keys(STYLE_VARS).forEach(function (key) {
      if (style[key]) root.style.setProperty(STYLE_VARS[key], style[key]);
      // Optional part colours: empty means "inherit", so clear any earlier value.
      else if (/^(heading|title|subtitle|price|compare|border|hoverBackground|hoverBorder|hoverText)Color$/.test(key)) root.style.removeProperty(STYLE_VARS[key]);
    });
    if (style.borderRadius != null) root.style.setProperty("--vdp-radius", style.borderRadius + "px");
    if (style.spacing != null) root.style.setProperty("--vdp-space", style.spacing + "px");
    if (style.borderWidth != null) root.style.setProperty("--vdp-border-width", style.borderWidth + "px");
    root.classList.remove("vdp-tiers--stack", "vdp-tiers--grid", "vdp-tiers--cards");
    root.classList.add("vdp-tiers--" + layoutName(style));
  }

  function layoutName(style) {
    return style && (style.layout === "grid" || style.layout === "cards") ? style.layout : "stack";
  }

  /** Whole-number % saved per unit (same as savePercent in app/lib/offers.ts). */
  function savePercent(unit, tier) {
    if (!tier || tier.type === "none") return 0;
    if (tier.type === "percentage") return Math.max(0, Math.min(tier.value, 100));
    if (!(unit > 0)) return 0;
    return Math.max(0, Math.round((1 - tierUnitPrice(unit, tier) / unit) * 100));
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function findProductForm(root) {
    var section = root.closest("[id^='shopify-section-']") || document;
    var forms = section.querySelectorAll("form[action*='/cart/add']");
    if (!forms.length) forms = document.querySelectorAll("form[action*='/cart/add']");
    // Skip hidden installment / quick-add forms if a visible one exists.
    for (var i = 0; i < forms.length; i++) {
      if (forms[i].querySelector("[name='id']") && forms[i].offsetParent !== null) return forms[i];
    }
    return forms[0] || null;
  }

  function quantityInputs(form) {
    if (!form) return [];
    var inputs = Array.prototype.slice.call(form.querySelectorAll("[name='quantity']"));
    if (form.id) {
      inputs = inputs.concat(
        Array.prototype.slice.call(document.querySelectorAll("[name='quantity'][form='" + form.id + "']")),
      );
    }
    if (!inputs.length) {
      var hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.name = "quantity";
      hidden.value = "1";
      form.appendChild(hidden);
      inputs = [hidden];
    }
    return inputs;
  }

  function init(root) {
    var data = readJson(root, "[data-vdp-offers]");
    var product = readJson(root, "[data-vdp-product]");
    if (!data || !product || !data.offers) return;

    var offer = findOffer(data.offers, product);
    if (!offer) return;
    builtinRounding = data.builtin === true;

    // Sold in multiples of `pack` (minimum too). 1 = sold singly.
    var pack = Math.max(1, Math.floor(Number(offer.packSize)) || 1);
    var display = offer.display || {};
    var style = offer.style || data.settings || {};
    applyStyle(root, style);
    var cards = layoutName(style) === "cards";
    var vatRate = style.vatRate == null ? 20 : Number(style.vatRate) || 0;
    // Shopify prices include VAT on stores set up that way (Settings > Taxes).
    var taxesIncluded = root.getAttribute("data-taxes-included") === "true";
    /** Price each with and without VAT, in cents. */
    function vatPrices(cents) {
      var factor = (100 + vatRate) / 100;
      return taxesIncluded
        ? { inc: cents, ex: Math.round(cents / factor) }
        : { inc: Math.round(cents * factor), ex: cents };
    }
    var shopSettings = data.settings || {};
    var activeCurrency =
      (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || root.getAttribute("data-currency");
    var moneyFormat =
      appMoneyFormat(shopSettings.currencyFormat, activeCurrency) ||
      root.getAttribute("data-money-format") ||
      "${{amount}}";
    var displayFormat = display.hideDecimals
      ? moneyFormat.replace(/\{\{\s*amount(_with_comma_separator)?\s*\}\}/, function (_, comma) {
          return comma ? "{{amount_no_decimals_with_comma_separator}}" : "{{amount_no_decimals}}";
        })
      : moneyFormat;
    var text = {
      each: display.eachPriceText != null ? display.eachPriceText : root.getAttribute("data-text-each") || "each",
      total: display.totalText != null ? display.totalText : "Total:",
      lowStock: display.lowStockText || root.getAttribute("data-text-low-stock") || "Only {count} left in stock",
      outOfStock: display.outOfStockText || "This product is out of stock!",
      lowerQty: display.lowerQtyText || "Please choose a smaller quantity.",
    };

    var sorted = offer.tiers
      .map(function (t, i) {
        return { tier: t, index: i };
      })
      .sort(function (a, b) {
        return a.tier.minQty - b.tier.minQty;
      });

    // Bands in quantity order; null = full-price card below the first tier.
    var bands = sorted.slice();
    if (!sorted.length || (offer.showSingleTier && sorted[0].tier.minQty > pack)) bands.unshift(null);
    var bandQty = bands.map(function (b) {
      return { minQty: b ? b.tier.minQty : pack };
    });
    var rows = bands.map(function (b, i) {
      return {
        qty: bandQty[i].minQty,
        tier: b ? b.tier : null,
        index: b ? b.index : -1,
        customTitle: (b && b.tier.title) || "",
        title: (b && b.tier.title) || rangeTitle(bandQty, i, display.unitName, pack),
        subtitle: (b && b.tier.subtitle) || "",
        badge: (b && b.tier.badge) || "",
      };
    });

    var form = findProductForm(root);
    var list = root.querySelector("[data-vdp-list]");
    var heading = root.querySelector("[data-vdp-heading]");
    heading.textContent = offer.heading || "";
    if (offer.headingLines === false) heading.classList.add("vdp-tiers__heading--plain");
    var totalEl = root.querySelector("[data-vdp-total]");
    var footer = root.querySelector("[data-vdp-footer]");
    if (footer) {
      footer.textContent = display.footerText || "";
      footer.hidden = !display.footerText;
    }

    // A pack size with no discounts: show the pack price but no cards.
    if (
      pack > 1 &&
      rows.every(function (r) {
        return !r.tier || r.tier.type === "none";
      })
    ) {
      list.hidden = true;
      heading.hidden = true;
    }

    // "£10.20 per Carton of 6 Boxes (Excl. VAT)", then the price of one.
    var packEl = root.querySelector("[data-vdp-pack]");
    function renderPack() {
      if (!packEl || pack <= 1) return;
      var row = rows[Math.max(0, current)];
      var each = vatPrices(tierUnitPrice(variantPrice(), row.tier));
      var ex = vatRate > 0 ? " " + (root.getAttribute("data-text-ex-vat") || "(Excl. VAT)") : "";
      var unitText = root.getAttribute("data-text-pack-unit") || "per unit";
      var perPack = (root.getAttribute("data-text-pack-per") || "per {pack} of {count} {items}")
        .replace("{pack}", (offer.packName || "").trim() || "Pack")
        .replace("{count}", String(pack))
        .replace("{items}", (display.unitName || "").trim())
        .trim();
      var lines = [
        [vatPrices(tierTotal(variantPrice(), row.tier, pack)).ex, perPack + ex],
        [each.ex, unitText + ex],
      ];
      if (vatRate > 0) lines.push([each.inc, unitText + " " + (root.getAttribute("data-text-inc-vat") || "(Incl. VAT)")]);
      packEl.textContent = "";
      lines.forEach(function (l) {
        var line = el("div", "vdp-pack__line");
        line.appendChild(el("span", "vdp-pack__price", formatMoney(l[0], displayFormat)));
        line.appendChild(document.createTextNode(" "));
        line.appendChild(el("span", "vdp-pack__text", l[1]));
        packEl.appendChild(line);
      });
      packEl.hidden = false;
      hideThemePrice();
    }

    // The pack lines already include the unit price with and without VAT, so
    // hide the theme's own price beside this block. Only touches a block that
    // holds this product's price and nothing else but VAT wording.
    function hideThemePrice() {
      var wrapper = root.closest(".shopify-app-block") || root;
      if (!wrapper.parentElement) return;
      var v = vatPrices(variantPrice());
      var prices = [formatMoney(v.inc, moneyFormat), formatMoney(v.ex, moneyFormat)];
      Array.prototype.forEach.call(wrapper.parentElement.children, function (node) {
        if (node === wrapper || /^(SCRIPT|STYLE|NOSCRIPT|LINK|FORM)$/.test(node.tagName) || node.querySelector("input, button, select")) return;
        var words = node.textContent;
        var hasPrice = prices.some(function (price) {
          return words.indexOf(price) !== -1;
        });
        if (!hasPrice) return;
        var rest = words.replace(/\b(inc|incl|including|ex|exc|excl|excluding|vat|tax)\b/gi, "").replace(/[\d\s.,:()/|£$€-]/g, "");
        if (!rest) node.style.setProperty("display", "none", "important");
      });
    }

    /** Is this form (main or sticky "add to basket") for this product? */
    function isProductForm(f) {
      var idInput = f && f.querySelector("[name='id']");
      var id = Number(idInput && idInput.value);
      return product.variants.some(function (v) {
        return v.id === id;
      });
    }

    /**
     * Nearest quantity that can be bought. One step down from a valid quantity
     * (the theme's minus button) drops a pack; anything else rounds up.
     */
    function packQty(qty, last) {
      var n = qty === last - 1 ? Math.floor(qty / pack) : Math.ceil(qty / pack);
      return Math.max(1, n || 0) * pack;
    }

    /** Corrects a quantity box. Returns true if it had to change. */
    function snapInput(input) {
      if (input.getAttribute("step") !== String(pack)) {
        input.setAttribute("min", String(pack));
        input.setAttribute("step", String(pack));
      }
      var typed = Number(input.value);
      var qty = packQty(typed, input.__vdpQty || pack);
      input.__vdpQty = qty;
      if (typed === qty) return false;
      input.value = String(qty);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    // Many themes change the box from their +/- buttons without a real change
    // event, so this also runs on a timer (never while the shopper is typing).
    function snapAll() {
      if (pack <= 1) return;
      Array.prototype.forEach.call(document.querySelectorAll("[name='quantity']"), function (input) {
        if (input !== document.activeElement && isProductForm(input.form)) snapInput(input);
      });
    }

    function arrowKeys(e, i) {
      var next = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (!next) return;
      e.preventDefault();
      // Skip tiers there isn't enough stock for.
      var j = i;
      for (var step = 0; step < rows.length; step++) {
        j = (j + next + rows.length) % rows.length;
        if (!buttons[j].el.disabled) break;
      }
      if (j === i) return;
      select(j, true);
      buttons[j].el.focus();
    }

    var buttons = rows.map(function (row, i) {
      var btn = el("button", "vdp-tier" + (row.badge ? " vdp-tier--has-badge" : ""));
      btn.type = "button";
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      if (row.badge) btn.appendChild(el("span", "vdp-tier__badge", row.badge));
      if (cards) {
        // "Price cards": Add 18 / £4.89/unit / Save 5%.
        var cardTitle = el("span", "vdp-tier__title");
        var cardPrice = el("span", "vdp-tier__unit");
        var cardNote = el("span", "vdp-tier__save");
        btn.appendChild(cardTitle);
        if (row.subtitle) btn.appendChild(el("span", "vdp-tier__subtitle", row.subtitle));
        btn.appendChild(cardPrice);
        btn.appendChild(cardNote);
        var cardStock = el("span", "vdp-tier__stock");
        cardStock.hidden = true;
        btn.appendChild(cardStock);
        btn.addEventListener("click", function () {
          select(i, true);
        });
        btn.addEventListener("keydown", function (e) {
          arrowKeys(e, i);
        });
        list.appendChild(btn);
        return { el: btn, title: cardTitle, unit: cardPrice, note: cardNote, stock: cardStock };
      }
      btn.appendChild(el("span", "vdp-tier__radio"));
      var main = el("span", "vdp-tier__main");
      var title = el("span", "vdp-tier__title");
      title.appendChild(el("span", "vdp-tier__name", row.title));
      var tag = el("span", "vdp-tier__tag");
      title.appendChild(tag);
      main.appendChild(title);
      if (row.subtitle) main.appendChild(el("span", "vdp-tier__subtitle", row.subtitle));
      var stockNote = el("span", "vdp-tier__stock");
      stockNote.hidden = true;
      main.appendChild(stockNote);
      btn.appendChild(main);
      var prices = el("span", "vdp-tier__prices");
      var price = el("span", "vdp-tier__price");
      var suffix = el("span", "vdp-tier__each");
      var compare = el("span", "vdp-tier__compare");
      prices.appendChild(price);
      prices.appendChild(suffix);
      prices.appendChild(compare);
      btn.appendChild(prices);
      btn.addEventListener("click", function () {
        select(i, true);
      });
      btn.addEventListener("keydown", function (e) {
        arrowKeys(e, i);
      });
      list.appendChild(btn);
      return { el: btn, tag: tag, price: price, suffix: suffix, compare: compare, stock: stockNote };
    });

    var current = -1;

    function currentVariant() {
      var idInput = form && form.querySelector("[name='id']");
      var id = Number(idInput && idInput.value) || product.selectedVariant;
      for (var i = 0; i < product.variants.length; i++) {
        if (product.variants[i].id === id) return product.variants[i];
      }
      return product.variants[0] || null;
    }

    function variantPrice() {
      var v = currentVariant();
      return v ? v.price : 0;
    }

    // Units that can be bought, or null when stock isn't limited
    // (not tracked, or "continue selling when out of stock" is on).
    // Units of each variant already in the basket, so "Only X left" counts
    // what can still be added (the theme refuses more than that).
    var inCart = {};
    function refreshCart() {
      var rootUrl = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
      fetch(rootUrl + "cart.js", { credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(function (r) {
          return r.ok ? r.json() : null;
        })
        .then(function (cart) {
          if (!cart || !cart.items) return;
          inCart = {};
          cart.items.forEach(function (item) {
            inCart[item.variant_id] = (inCart[item.variant_id] || 0) + item.quantity;
          });
          renderStock();
        })
        .catch(function () {});
    }

    function variantStock() {
      var v = currentVariant();
      if (!v || typeof v.stock !== "number") return null;
      return Math.max(0, v.stock - (inCart[v.id] || 0));
    }

    // Tiers needing more than the stock left are greyed out. If the chosen tier
    // is one of them, move to the biggest tier that can still be bought.
    // A tier needing more than the stock left shows a warning line. In
    // "disable" mode it's also greyed out and the selection moves to the
    // biggest tier that can still be bought.
    function renderStock() {
      var stock = variantStock();
      var disable = display.stockMode === "disable";
      var best = -1;
      rows.forEach(function (row, i) {
        var short = stock !== null && row.qty > stock;
        var b = buttons[i];
        b.el.disabled = short && disable;
        b.el.classList.toggle("vdp-tier--short", short);
        var note = !short ? "" : stock > 0 ? text.lowStock.replace(/\{count\}/g, String(stock)) : text.outOfStock;
        b.stock.textContent = note;
        b.stock.hidden = !note;
        if (!b.el.disabled) best = i;
      });
      if (current >= 0 && buttons[current].el.disabled && best >= 0) select(best, true);
      return best;
    }

    function renderTotal() {
      if (!totalEl) return;
      var show = display.showTotal && current >= 0;
      totalEl.hidden = !show;
      if (!show) return;
      var row = rows[current];
      totalEl.textContent = text.total + " " + formatMoney(tierTotal(variantPrice(), row.tier, row.qty), displayFormat);
    }

    function renderPrices() {
      renderPack();
      var unit = variantPrice();
      var showEach = display.priceDisplay === "each";
      if (cards) {
        rows.forEach(function (row, i) {
          var b = buttons[i];
          var eachPrice = tierUnitPrice(unit, row.tier);
          var pct = savePercent(unit, row.tier);
          var fill = function (template, cents) {
            var v = vatPrices(eachPrice);
            return String(template)
              .replace(/\{qty\}/g, String(row.qty))
              .replace(/\{price\}/g, formatMoney(cents, displayFormat))
              .replace(/\{inc_vat\}/g, formatMoney(v.inc, displayFormat))
              .replace(/\{ex_vat\}/g, formatMoney(v.ex, displayFormat))
              .replace(/\{percent\}/g, String(pct));
          };
          b.title.textContent = row.customTitle || fill(style.cardTitleText || "Add {qty}", eachPrice);
          // Cards show prices ex VAT; the full-price line shows the price with VAT.
          b.unit.textContent = fill(style.cardPriceText || "{price}/unit", vatPrices(eachPrice).ex);
          b.note.textContent =
            pct > 0
              ? fill(style.cardSaveText || "Save {percent}%", eachPrice)
              : vatRate > 0
                ? fill(style.cardVatText || "{price} Inc VAT", vatPrices(eachPrice).inc)
                : "";
          b.note.hidden = !b.note.textContent;
        });
        renderTotal();
        return;
      }
      rows.forEach(function (row, i) {
        var b = buttons[i];
        var eachPrice = tierUnitPrice(unit, row.tier);
        var discounted = eachPrice < unit;
        b.price.textContent = formatMoney(showEach ? eachPrice : tierTotal(unit, row.tier, row.qty), displayFormat);
        b.suffix.textContent = showEach && text.each ? " " + text.each : "";
        b.suffix.hidden = !b.suffix.textContent;
        var showCompare = display.showCompareAt !== false && discounted;
        b.compare.textContent = showCompare ? formatMoney(showEach ? unit : unit * row.qty, displayFormat) : "";
        b.compare.hidden = !showCompare;
        b.tag.textContent =
          display.showDiscountTag !== false ? discountTag(display.discountTagText, row.tier, unit, moneyFormat) : "";
        b.tag.hidden = !b.tag.textContent;
      });
      renderTotal();
    }

    // Optionally show the picked tier's price each in the theme's own price
    // (e.g. "£1.99 inc. VAT / £1.66 ex. VAT" at the top of the page). Themes
    // differ, so find short text in this product's section showing the
    // full price (with or without VAT) and swap in the tier's price.
    var themeSection = root.closest("[id^='shopify-section-']");
    // On in the store's Settings or in this offer's own style.
    var swapPrice = !!(style.updateProductPrice || shopSettings.updateProductPrice);
    var swapped = []; // { node, original, written }
    function themePriceSwap() {
      if (!swapPrice || !themeSection) return;
      swapped = swapped.filter(function (s) {
        if (s.node.nodeValue !== s.written) return false; // The theme redrew it.
        s.node.nodeValue = s.original;
        return true;
      });
      var row = rows[current];
      if (!row) return;
      var unit = variantPrice();
      var each = tierUnitPrice(unit, row.tier);
      if (each === unit) {
        swapped = [];
        return;
      }
      var from = vatPrices(unit);
      var to = vatPrices(each);
      var pairs = [];
      [moneyFormat, displayFormat].forEach(function (f) {
        pairs.push([formatMoney(from.inc, f), formatMoney(to.inc, f)]);
        if (from.ex !== from.inc) pairs.push([formatMoney(from.ex, f), formatMoney(to.ex, f)]);
      });
      var walker = document.createTreeWalker(themeSection, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var parent = n.parentNode;
          if (!parent || root.contains(parent) || parent.closest("script, style, select, option, textarea, form [type='hidden']")) {
            return NodeFilter.FILTER_REJECT;
          }
          return n.nodeValue.trim().length && n.nodeValue.length <= 60 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        },
      });
      var node;
      while ((node = walker.nextNode())) {
        var text = node.nodeValue;
        for (var p = 0; p < pairs.length; p++) {
          var at = text.indexOf(pairs[p][0]);
          // Skip "£11.99" when looking for "£1.99".
          if (at === -1 || /\d/.test(text.charAt(at + pairs[p][0].length))) continue;
          var written = text.slice(0, at) + pairs[p][1] + text.slice(at + pairs[p][0].length);
          var existing = null;
          for (var k = 0; k < swapped.length; k++) if (swapped[k].node === node) existing = swapped[k];
          if (existing) existing.written = written;
          else swapped.push({ node: node, original: text, written: written });
          node.nodeValue = written;
          break;
        }
      }
    }
    function scheduleThemePriceSwap() {
      if (!swapPrice) return;
      themePriceSwap();
      // Some themes redraw their price after a quantity or variant change.
      setTimeout(themePriceSwap, 150);
      setTimeout(themePriceSwap, 600);
    }

    function select(i, updateQuantity) {
      current = i;
      buttons.forEach(function (b, j) {
        b.el.setAttribute("aria-checked", j === i ? "true" : "false");
        b.el.tabIndex = j === i ? 0 : -1;
      });
      renderTotal();
      renderPack();
      scheduleThemePriceSwap();
      if (!updateQuantity) return;
      quantityInputs(form).forEach(function (input) {
        input.value = String(rows[i].qty);
        input.__vdpQty = rows[i].qty;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      root.dispatchEvent(new CustomEvent("vdp:tier-selected", { bubbles: true, detail: { quantity: rows[i].qty } }));
    }

    // When the shopper types a quantity, highlight the tier it falls into.
    function syncFromQuantity(e) {
      if (!e.target || e.target.name !== "quantity") return;
      // Correcting the box fires another change event, which does the rest.
      if (pack > 1 && isProductForm(e.target.form) && snapInput(e.target)) return;
      var qty = Number(e.target.value) || 1;
      var match = 0;
      rows.forEach(function (row, i) {
        if (qty >= row.qty && !buttons[i].el.disabled) match = i;
      });
      if (match !== current) select(match, false);
    }
    document.addEventListener("change", syncFromQuantity);

    // Themes swap the variant id without firing events, so watch it.
    var lastVariant = null;
    function watchVariant() {
      var idInput = form && form.querySelector("[name='id']");
      var id = idInput && idInput.value;
      if (id !== lastVariant) {
        lastVariant = id;
        renderPrices();
        renderStock();
        scheduleThemePriceSwap();
      }
      snapAll();
      // Themes can redraw their price after a variant change.
      if (pack > 1) hideThemePrice();
    }
    document.addEventListener("change", watchVariant);
    setInterval(watchVariant, 600);
    // Correct the box straight after a +/- press, so quick presses each move a pack.
    document.addEventListener("click", function () {
      setTimeout(snapAll, 0);
    });

    var initial = 0;
    rows.forEach(function (row, i) {
      if (row.tier && row.index === offer.preselectTier) initial = i;
    });
    renderPrices();
    var available = renderStock();
    if (buttons[initial].el.disabled && available >= 0) initial = available;
    root.hidden = false;
    select(initial, true);

    // Keep the basket count current: on load, after adding to the basket, and
    // on the cart events common themes fire.
    refreshCart();
    if (form) {
      form.addEventListener("submit", function () {
        setTimeout(refreshCart, 1500);
      });
      // AJAX themes often skip the submit event and just handle the button click.
      form.addEventListener("click", function (e) {
        if (e.target && e.target.closest && e.target.closest("[type='submit'], [name='add']")) {
          setTimeout(refreshCart, 1500);
        }
      });
    }
    ["cart:updated", "cart:refresh", "cart:change", "cart-update", "ajaxProduct:added"].forEach(function (name) {
      document.addEventListener(name, function () {
        setTimeout(refreshCart, 300);
      });
    });
    window.addEventListener("pageshow", function (e) {
      if (e.persisted) refreshCart();
    });

    // Stop Add to basket asking for more than is left. Otherwise Shopify adds
    // what it has (e.g. 65 of 72) and the theme shows an error anyway.
    // Capture phase on window runs before the theme's own handlers.
    var alertEl = el("div", "vdp-tiers__alert");
    alertEl.setAttribute("role", "alert");
    alertEl.hidden = true;
    root.appendChild(alertEl);
    function requestedQty() {
      var inputs = quantityInputs(form);
      return inputs.length ? Number(inputs[0].value) || 1 : 1;
    }
    function blockIfShort(e) {
      if (!form) return;
      var t = e.target;
      var btn = e.type === "click" && t && t.closest ? t.closest("[type='submit'], [name='add']") : null;
      var isAdd = (e.type === "submit" && t === form) || (btn && (btn.form === form || form.contains(btn)));
      if (!isAdd) return;
      var stock = variantStock();
      var qty = requestedQty();
      if (stock === null || qty <= stock) {
        alertEl.hidden = true;
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      alertEl.textContent =
        stock > 0 ? text.lowStock.replace(/\{count\}/g, String(stock)) + ". " + text.lowerQty : text.outOfStock;
      alertEl.hidden = false;
    }
    // Last check before adding: a wrong quantity is corrected and the shopper
    // told, rather than adding a number they didn't choose.
    function blockIfNotPack(e) {
      if (pack <= 1) return;
      var t = e.target;
      var btn = e.type === "click" && t && t.closest ? t.closest("[type='submit'], [name='add']") : null;
      var target = e.type === "submit" ? t : btn && (btn.form || btn.closest("form"));
      if (!target || !/\/cart\/add/.test(target.getAttribute("action") || "") || !isProductForm(target)) return;
      var changed = quantityInputs(target).filter(snapInput);
      if (!changed.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      alertEl.textContent = (root.getAttribute("data-text-pack-only") || "Sold in multiples of {count}. Quantity changed to {quantity}.")
        .replace("{count}", String(pack))
        .replace("{quantity}", changed[0].value);
      alertEl.hidden = false;
    }
    window.addEventListener("click", blockIfNotPack, true);
    window.addEventListener("submit", blockIfNotPack, true);
    window.addEventListener("click", blockIfShort, true);
    window.addEventListener("submit", blockIfShort, true);
    document.addEventListener("change", function (e) {
      if (e.target && e.target.name === "quantity") alertEl.hidden = true;
    });
  }

  function boot() {
    document.querySelectorAll("[data-vdp-root]").forEach(function (root) {
      if (root.__vdpInit) return;
      root.__vdpInit = true;
      init(root);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
  // Re-run when the block is added or moved in the theme editor.
  document.addEventListener("shopify:section:load", boot);
})();
