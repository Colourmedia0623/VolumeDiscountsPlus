/* Volume Discounts Plus: keeps products sold in packs to whole packs in the
 * basket. Loaded by the tier block (product pages) and by the "Pack sizes in
 * the basket" app embed (every page).
 *
 * Themes change the basket with fetch() calls to Shopify's cart endpoints, so
 * quantities are corrected on their way through and the theme draws the right
 * number itself. This is not a checkout rule: a shopper with JavaScript off
 * can still get round it.
 */
(function () {
  "use strict";

  if (window.__vdpPacksLoaded) return;
  window.__vdpPacksLoaded = true;

  var nativeFetch = window.fetch;
  var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  var MESSAGE_KEY = "vdp-pack-message";
  var RELOAD_KEY = "vdp-pack-reloaded";

  function readAll(selector) {
    return Array.prototype.map
      .call(document.querySelectorAll(selector), function (node) {
        try {
          return JSON.parse(node.textContent);
        } catch (e) {
          return null;
        }
      })
      .filter(Boolean);
  }

  var data = readAll("[data-vdp-offers]")[0];
  var offers = (data && data.offers) || [];
  if (
    !offers.some(function (o) {
      return o.packSize > 1;
    })
  )
    return;

  // ----- Which pack size applies -------------------------------------------

  // product id -> collection ids
  var collections = {};
  readAll("[data-vdp-product]").forEach(function (p) {
    collections[p.id] = p.collections || [];
  });
  readAll("[data-vdp-cart-products]").forEach(function (list) {
    list.forEach(function (p) {
      collections[p.id] = p.collections || [];
    });
  });
  var cardProducts = {}; // handle -> product
  readAll("[data-vdp-card-products]").forEach(function (list) {
    list.filter(Boolean).forEach(function (p) {
      collections[p.id] = p.collections || [];
      cardProducts[p.handle] = p;
    });
  });
  var usesCollections = offers.some(function (o) {
    return o.scope === "collections";
  });

  /** Same choice of offer as findOffer in volume-tiers.js: the first match wins. */
  function offerFor(productId) {
    var now = new Date();
    var mine = collections[productId] || [];
    for (var i = 0; i < offers.length; i++) {
      var o = offers[i];
      if (o.startsAt && new Date(o.startsAt) > now) continue;
      if (o.endsAt && new Date(o.endsAt) <= now) continue;
      if (!(o.tiers && o.tiers.length) && !(o.packSize > 1)) continue;
      var match =
        o.scope === "all" ||
        (o.scope === "products" && o.productIds.indexOf(productId) !== -1) ||
        (o.scope === "collections" &&
          o.collectionIds.some(function (id) {
            return mine.indexOf(id) !== -1;
          }));
      if (match) return o;
    }
    return null;
  }

  function packFor(productId) {
    var o = offerFor(productId);
    return Math.max(1, Math.floor(Number(o && o.packSize)) || 1);
  }

  /** Collections aren't in the cart data, so read them from the product's page. */
  function learnCollections(cart) {
    if (!usesCollections) return Promise.resolve(cart);
    var unknown = cart.items.filter(function (item) {
      return !collections[item.product_id];
    });
    return Promise.all(
      unknown.map(function (item) {
        return nativeFetch(root + "products/" + item.handle)
          .then(function (r) {
            return r.text();
          })
          .then(function (html) {
            var node = new DOMParser().parseFromString(html, "text/html").querySelector("[data-vdp-product]");
            collections[item.product_id] = (node && JSON.parse(node.textContent).collections) || [];
          })
          .catch(function () {});
      }),
    ).then(function () {
      return cart;
    });
  }

  // ----- Quantities ---------------------------------------------------------

  /**
   * Whole-pack quantity for a change from `current` to `wanted`. A small step
   * down (the minus button) drops a pack; anything else rounds up. 0 removes.
   */
  function wholePacks(wanted, current, pack) {
    if (pack <= 1 || !(wanted > 0) || wanted % pack === 0) return wanted;
    var stepDown = wanted < current && current - wanted < pack;
    var packs = stepDown ? Math.floor(wanted / pack) : Math.ceil(wanted / pack);
    return Math.max(1, packs) * pack;
  }

  var cart = null;
  function loadCart() {
    return nativeFetch(root + "cart.js", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } })
      .then(function (r) {
        return r.json();
      })
      .then(learnCollections)
      .then(function (c) {
        cart = c;
        return c;
      });
  }

  /** The cart line for an id sent by a theme: a line key or a variant id. */
  function lineFor(id) {
    if (!cart || id == null) return null;
    var key = String(id);
    return (
      cart.items.filter(function (item) {
        return item.key === key || String(item.variant_id) === key;
      })[0] || null
    );
  }

  function corrected(line, wanted) {
    var n = Number(wanted);
    if (!line || !isFinite(n)) return wanted;
    var pack = packFor(line.product_id);
    var qty = wholePacks(n, line.quantity, pack);
    // No message for the +/- buttons: moving a pack is what they're for.
    if (qty !== n && Math.abs(n - line.quantity) !== 1) say(pack, qty);
    return qty;
  }

  // ----- Message ------------------------------------------------------------

  function text(pack, qty) {
    var node = document.querySelector("[data-text-pack-only]");
    return ((node && node.getAttribute("data-text-pack-only")) || "Sold in multiples of {count}. Quantity changed to {quantity}.")
      .replace("{count}", String(pack))
      .replace("{quantity}", String(qty));
  }

  var toast;
  var toastTimer;
  function show(message) {
    if (!toast) {
      toast = document.createElement("div");
      toast.setAttribute("role", "status");
      toast.style.cssText =
        "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483000;max-width:90vw;" +
        "padding:12px 18px;border-radius:8px;background:#1a1a1a;color:#fff;font-size:15px;line-height:1.4;text-align:center";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.style.display = "none";
    }, 5000);
  }
  function say(pack, qty) {
    show(text(pack, qty));
  }

  // ----- Correcting what's already in the basket ------------------------------

  function changeLine(line, quantity, extra) {
    var body = { id: line.key, quantity: quantity };
    if (extra && extra.sections) {
      body.sections = extra.sections;
      if (extra.sections_url) body.sections_url = extra.sections_url;
    }
    return nativeFetch(root + "cart/change.js", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.ok ? r.json() : null;
    });
  }

  /**
   * Rounds every wrong line up to whole packs, or down when there isn't the
   * stock. Resolves with the last cart response, or null if nothing changed.
   */
  function fixCart(extra) {
    return loadCart().then(function (c) {
      var wrong = c.items.filter(function (item) {
        return item.quantity % packFor(item.product_id) !== 0;
      });
      var last = null;
      return wrong
        .reduce(function (before, line) {
          return before.then(function () {
            var pack = packFor(line.product_id);
            var up = Math.ceil(line.quantity / pack) * pack;
            var down = up - pack;
            return changeLine(line, up, extra).then(function (result) {
              var now =
                result &&
                result.items.filter(function (item) {
                  return item.key === line.key;
                })[0];
              if (now && now.quantity === up) {
                last = result;
                say(pack, up);
                return;
              }
              if (!down) return;
              return changeLine(line, down, extra).then(function (second) {
                if (!second) return;
                last = second;
                say(pack, down);
              });
            });
          });
        }, Promise.resolve())
        .then(function () {
          if (last) cart = last;
          return last;
        });
    });
  }

  // ----- The theme's cart requests --------------------------------------------

  function parseBody(body) {
    if (typeof body === "string") {
      try {
        return { kind: "json", value: JSON.parse(body) };
      } catch (e) {
        return { kind: "form", value: new URLSearchParams(body), string: true };
      }
    }
    if (body instanceof FormData || body instanceof URLSearchParams) return { kind: "form", value: body };
    return null;
  }

  function field(parsed, name) {
    return parsed.kind === "json" ? parsed.value[name] : parsed.value.get(name);
  }

  function correctChange(parsed) {
    var line = field(parsed, "line");
    var item = line ? cart.items[Number(line) - 1] : lineFor(field(parsed, "id"));
    var qty = field(parsed, "quantity");
    if (!item || qty == null) return;
    var next = corrected(item, qty);
    if (parsed.kind === "json") parsed.value.quantity = next;
    else parsed.value.set("quantity", String(next));
  }

  function correctUpdate(parsed) {
    if (parsed.kind !== "json" || !parsed.value.updates) return;
    var updates = parsed.value.updates;
    Object.keys(updates).forEach(function (key) {
      var item = Array.isArray(updates) ? cart.items[Number(key)] : lineFor(key);
      if (item) updates[key] = corrected(item, updates[key]);
    });
  }

  window.fetch = function (input, init) {
    var self = this === undefined ? window : this;
    var args = arguments;
    var pass = function () {
      return nativeFetch.apply(self, args);
    };
    var url = typeof input === "string" ? input : input instanceof URL ? input.href : "";
    var match = /\/cart\/(add|change|update)(\.js)?(\?|$)/.exec(url);
    var parsed = match && init && init.body ? parseBody(init.body) : null;
    if (!parsed) return pass();

    if (match[1] === "add") {
      // Add first, then correct the line: it may join a quantity already there.
      return pass().then(function (response) {
        if (!response.ok) return response;
        var extra = { sections: field(parsed, "sections"), sections_url: field(parsed, "sections_url") };
        return fixCart(extra)
          .then(function (fixed) {
            if (!fixed || !fixed.sections) return response;
            return response
              .clone()
              .json()
              .then(function (json) {
                json.sections = fixed.sections;
                return new Response(JSON.stringify(json), { status: 200, headers: { "Content-Type": "application/json" } });
              });
          })
          .catch(function () {
            return response;
          });
      });
    }

    return loadCart()
      .then(function () {
        (match[1] === "change" ? correctChange : correctUpdate)(parsed);
        var body = parsed.kind === "json" ? JSON.stringify(parsed.value) : parsed.string ? parsed.value.toString() : parsed.value;
        return Object.assign({}, init, { body: body });
      })
      .catch(function () {
        return init;
      })
      .then(function (next) {
        return nativeFetch.call(self, input, next);
      })
      .then(function (response) {
        if (response.ok) loadCart().catch(function () {});
        return response;
      });
  };

  // The basket page's own form posts the numbers in its boxes, so correct any
  // that were typed and not saved yet before it goes to checkout.
  function correctForm(form) {
    if (!form || !cart) return;
    Array.prototype.forEach.call(form.querySelectorAll("[name='updates[]']"), function (input, i) {
      var line = lineFor(input.dataset.id) || cart.items[i];
      if (!line) return;
      var qty = wholePacks(Number(input.value), line.quantity, packFor(line.product_id));
      if (String(qty) !== input.value) input.value = String(qty);
    });
  }
  window.addEventListener(
    "submit",
    function (e) {
      correctForm(e.target);
    },
    true,
  );
  window.addEventListener(
    "click",
    function (e) {
      var button = e.target && e.target.closest && e.target.closest("[name='checkout']");
      if (button) correctForm(button.form || button.closest("form"));
    },
    true,
  );

  // ----- Pack price on product cards -------------------------------------------

  var embed = document.querySelector("[data-vdp-pack-embed]");

  function formatMoney(cents, format) {
    return (format || "{{amount}}").replace(/\{\{\s*(\w+)\s*\}\}/, function (_, key) {
      var decimals = /no_decimals/.test(key) ? 0 : 2;
      var parts = (cents / 100).toFixed(decimals).split(".");
      var comma = /comma_separator/.test(key);
      var gap = comma ? "." : /apostrophe/.test(key) ? "'" : /space_separator/.test(key) ? " " : ",";
      var point = comma || /space_separator/.test(key) ? "," : ".";
      return parts[0].replace(/(\d)(?=(\d{3})+$)/g, "$1" + gap) + (parts[1] ? point + parts[1] : "");
    });
  }

  /** One item's price in cents when buying a single pack (a tier may already apply). */
  function unitPrice(price, offer) {
    var tier = (offer.tiers || [])
      .filter(function (t) {
        return t.minQty <= offer.packSize;
      })
      .sort(function (a, b) {
        return b.minQty - a.minQty;
      })[0];
    if (!tier || tier.type === "none") return price;
    var rate = (window.Shopify && window.Shopify.currency && Number(window.Shopify.currency.rate)) || 1;
    var amount = tier.value * 100 * rate;
    var each = price;
    if (tier.type === "percentage") each = price * (1 - Math.min(tier.value, 100) / 100);
    else if (tier.type === "amountOff") each = price - amount;
    else if (tier.type === "fixedPrice") each = Math.min(price, amount);
    each = Math.max(0, each);
    if (tier.rounding) {
      var end = Math.round(Number(tier.rounding) * 100);
      var rounded = Math.floor((Math.round(each) - end) / 100) * 100 + end;
      if (rounded > 0 && rounded <= each) each = rounded;
    }
    return each;
  }

  function handleOf(link) {
    var m = /\/products\/([^/?#]+)/.exec(link.getAttribute("href") || "");
    return m ? decodeURIComponent(m[1]) : "";
  }

  /** The biggest element around a link that is only about that product. */
  function cardOf(link, handle) {
    var card = link;
    for (var node = link.parentElement; node && !/^(MAIN|SECTION|BODY)$/.test(node.tagName); node = node.parentElement) {
      var others = Array.prototype.some.call(node.querySelectorAll("a[href*='/products/']"), function (a) {
        return handleOf(a) !== handle;
      });
      if (others) break;
      card = node;
    }
    return card;
  }

  /** Does this element hold one of these prices, and nothing but prices and VAT wording? */
  function isPrice(node, cents) {
    var words = node.textContent;
    if (words.length > 300) return false;
    var rest = words
      .replace(/\b(from|inc|incl|including|ex|exc|excl|excluding|vat|tax|regular|sale|price)\b/gi, "")
      .replace(/[\d\s.,:()/|£$€-]/g, "");
    if (rest) return false;
    return (words.match(/\d[\d.,]*/g) || []).some(function (n) {
      return cents.indexOf(Number(n.replace(/\D/g, ""))) !== -1;
    });
  }

  function priceBlocks(node, cents, found) {
    Array.prototype.forEach.call(node.children, function (child) {
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BUTTON|SELECT)$/.test(child.tagName) || child.hasAttribute("data-vdp-card-price")) return;
      if (isPrice(child, cents)) found.push(child);
      else priceBlocks(child, cents, found);
    });
    return found;
  }

  function showCardPrices() {
    if (!embed) return;
    var rate = data.settings && data.settings.vatRate != null ? Number(data.settings.vatRate) || 0 : 20;
    var included = embed.getAttribute("data-taxes-included") === "true";
    Array.prototype.forEach.call(document.querySelectorAll("a[href*='/products/']"), function (link) {
      var handle = handleOf(link);
      var product = cardProducts[handle];
      var offer = product && offerFor(product.id);
      if (!offer || !(offer.packSize > 1)) return;
      var card = cardOf(link, handle);
      // Basket lines link to the product too, but show what one item costs.
      if (card === link || card.querySelector("[name='updates[]'], [data-vdp-root]") || card.closest("[data-vdp-root]")) return;
      var factor = (100 + rate) / 100;
      var blocks = priceBlocks(card, [product.price, Math.round(included ? product.price / factor : product.price * factor)], []);
      blocks = blocks.filter(function (block) {
        return !block.hasAttribute("data-vdp-hidden-price");
      });
      if (!blocks.length) return;
      var total = Math.round(unitPrice(product.price, offer) * offer.packSize);
      var line = document.createElement("div");
      line.setAttribute("data-vdp-card-price", "");
      var price = document.createElement("strong");
      price.style.fontSize = "1.2em";
      price.textContent =
        (product.varies ? (embed.getAttribute("data-text-card-from") || "From") + " " : "") +
        formatMoney(included ? Math.round(total / factor) : total, embed.getAttribute("data-money-format"));
      line.appendChild(price);
      line.appendChild(
        document.createTextNode(
          " " +
            (embed.getAttribute("data-text-card-per") || "per {pack} of {count}")
              .replace("{pack}", (offer.packName || "").trim() || "Pack")
              .replace("{count}", String(offer.packSize)),
        ),
      );
      if (rate > 0) {
        var vat = document.createElement("small");
        vat.textContent = " " + (embed.getAttribute("data-text-ex-vat") || "(Excl. VAT)");
        line.appendChild(vat);
      }
      // A theme redraw can bring its price back beside a line already added.
      var old = blocks[0].parentElement.querySelector("[data-vdp-card-price]");
      if (old) old.remove();
      blocks[0].parentElement.insertBefore(line, blocks[0]);
      blocks.forEach(function (block) {
        block.setAttribute("data-vdp-hidden-price", "");
        block.style.setProperty("display", "none", "important");
      });
    });
  }
  showCardPrices();
  // Filters, sorting, "load more" and the basket drawer add cards later.
  if (embed && window.MutationObserver) {
    var cardTimer;
    new MutationObserver(function () {
      clearTimeout(cardTimer);
      cardTimer = setTimeout(showCardPrices, 100);
    }).observe(document.body, { childList: true, subtree: true });
  }

  // Baskets filled before the pack size was set, or through a link: put them
  // right when a page opens, then reload once so the page shows it.
  function stored(key, value) {
    try {
      if (value === undefined) return sessionStorage.getItem(key);
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, value);
    } catch (e) {
      // Private browsing: carry on without it.
    }
    return null;
  }
  function checkOnOpen() {
    var message = stored(MESSAGE_KEY);
    if (message) {
      stored(MESSAGE_KEY, null);
      show(message);
    }
    fixCart()
      .then(function (fixed) {
        if (!fixed) {
          stored(RELOAD_KEY, null);
          return;
        }
        if (stored(RELOAD_KEY)) return;
        stored(RELOAD_KEY, "1");
        // Only reload if that was remembered, so it can never loop.
        if (!stored(RELOAD_KEY)) return;
        stored(MESSAGE_KEY, toast ? toast.textContent : "");
        window.location.reload();
      })
      .catch(function () {});
  }
  checkOnOpen();
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) checkOnOpen();
  });
})();
