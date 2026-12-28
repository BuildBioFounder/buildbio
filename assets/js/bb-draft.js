/* BuildBio start-builder draft (bb_draft_v1).
   Shared by start.html (writes the draft while a visitor builds without an
   account) and welcome.html (publishes it once the account exists). Also
   loadable in Node for the unit test (module.exports).

   Shape: { version:1, savedAt, vehicle:{year,make,model,trim,color,discipline?,makeTyped?,makeKept?},
            photo:{dataUrl,name}|null,
            mods:[{category,brand,part,notes,installer,shopLocation,rating,photo:{dataUrl}|null}],
            photosDropped?, localOnly?, publish?:{key,vehicleId,photoDone,modsDone,modsSaved?,disciplineDone} }
   vehicle.discipline is a disciplines.slug (optional); see DISCIPLINES below.
   vehicle.makeTyped marks a make the member typed under "Other" (bb-makes.js);
   makeKept remembers a "No, keep what I typed" answer so Resume does not ask again.

   Every storage access is wrapped: if localStorage is blocked (private mode,
   quota, disabled) the builder keeps working and the draft simply is not kept. */
(function (root) {
  'use strict';

  var KEY = 'bb_draft_v1';
  var MAX_CHARS = Math.floor(4.5 * 1024 * 1024);   // ~4.5 MB of serialized JSON
  var PHOTO_MAX = 1600, PHOTO_FALLBACK_MAX = 1200, JPEG_Q = 0.82;

  /* Build disciplines (founder 2026-10-24). Static mirror of the public
     `disciplines` table (slug + name, sort_order) so the no-account builder
     and the welcome card need no network. publish() resolves the slug to the
     live row id, so a renamed or reordered row never breaks a publish. */
  var DISCIPLINES = [
    { slug: 'daily-street', name: 'Daily / Street' },
    { slug: 'desert-baja', name: 'Desert / Baja' },
    { slug: 'drag', name: 'Drag' },
    { slug: 'drift', name: 'Drift' },
    { slug: 'overland', name: 'Overland' },
    { slug: 'pavement-princess', name: 'Pavement Princess' },
    { slug: 'rock-crawl', name: 'Rock Crawl' },
    { slug: 'show-stance', name: 'Show / Stance' },
    { slug: 'tow-rig-work-truck', name: 'Tow Rig / Work Truck' },
    { slug: 'track-time-attack', name: 'Track / Time Attack' }
  ];
  function disciplineName(slug) {
    for (var i = 0; i < DISCIPLINES.length; i++) if (DISCIPLINES[i].slug === slug) return DISCIPLINES[i].name;
    return null;
  }

  function storage() {
    try { var s = root.localStorage; return s || null; } catch (e) { return null; }
  }

  function read() {
    var s = storage(); if (!s) return null;
    try {
      var raw = s.getItem(KEY); if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || d.version !== 1 || !d.vehicle || !Array.isArray(d.mods)) return null;
      return d;
    } catch (e) { return null; }
  }

  function serialize(d) { return JSON.stringify(d); }

  /* Write a draft that has already been fitted. Returns true on success. */
  function writeRaw(d) {
    var s = storage(); if (!s) return false;
    try { s.setItem(KEY, serialize(d)); return true; } catch (e) { return false; }
  }

  function clear() {
    var s = storage(); if (!s) return false;
    try { s.removeItem(KEY); return true; } catch (e) { return false; }
  }

  /* Size cap. Pure apart from the optional shrinkProfile(dataUrl, maxSide)
     callback (canvas in the browser, a stub in the Node test), which may
     return a value or a Promise. Order: drop mod photos, then re-encode the
     profile photo at 1200px, then (last resort) drop the profile photo.
     Always resolves to a draft whose serialized length is <= cap. */
  function fit(draft, opts) {
    opts = opts || {};
    var cap = opts.cap || MAX_CHARS;
    var d = JSON.parse(serialize(draft));            // never mutate the caller's object
    if (serialize(d).length <= cap) return Promise.resolve(d);

    d.mods.forEach(function (m) { if (m.photo) { m.photo = null; d.photosDropped = true; } });
    if (serialize(d).length <= cap) return Promise.resolve(d);

    var step = (d.photo && d.photo.dataUrl && opts.shrinkProfile)
      ? Promise.resolve(opts.shrinkProfile(d.photo.dataUrl, PHOTO_FALLBACK_MAX)).then(function (u) {
          if (u) d.photo.dataUrl = u;
          d.photosDropped = true;
        }, function () {})
      : Promise.resolve();
    return step.then(function () {
      if (serialize(d).length <= cap) return d;
      if (d.photo) { d.photo = null; d.photosDropped = true; }
      return d;
    });
  }

  /* Build-funnel beacon (assets/js/bb-funnel.js), when the page loaded it.
     Absent in Node and on pages without the beacon: then a no-op. */
  function funnel(step) {
    try { if (root.bbFunnel && root.bbFunnel.track) root.bbFunnel.track(step); } catch (e) {}
  }

  function save(draft, opts) {
    return fit(draft, opts).then(function (d) {
      if (!writeRaw(d)) return null;
      funnel('draft_saved');   // bb-funnel sends it once per session
      return d;
    }, function () { return null; });
  }

  /* "Other" and the menu placeholders are not a model: older drafts could hold
     the word Other, which was published as the model name (QA 2026-12-27). */
  function realModel(m) { m = String(m || '').trim(); return !!m && m !== 'Other' && m !== '__manual__' && m !== '__other__'; }
  function hasVehicle(d) { return !!(d && d.vehicle && d.vehicle.year && String(d.vehicle.make || '').trim() && d.vehicle.make !== '__other__' && realModel(d.vehicle.model)); }
  /* VIN: optional and private (ledger 1643). The database applies the same rule. */
  function cleanVin(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function vinProblem(s) {
    var v = cleanVin(s);
    if (!String(s || '').trim()) return '';
    if (v.length < 6 || v.length > 17) return 'A VIN is usually 17 characters. Check it, or leave it blank.';
    if (v.length === 17 && /[IOQ]/.test(v)) return 'A 17-character VIN never uses the letters I, O or Q. Try 1 or 0.';
    return '';
  }
  function publishableMods(d) { return (d && d.mods || []).filter(function (m) { return m && m.part && String(m.part).trim(); }); }
  function hasContent(d) {
    if (!d) return false;
    var v = d.vehicle || {};
    return !!(v.year || v.make || v.model || v.trim || v.color || v.discipline || d.photo || publishableMods(d).length);
  }

  /* A build that is partly published, reopened in the builder. The mods that
     are already saved (the first publish.modsDone publishable ones) leave the
     editable list and the count restarts at 0, while the vehicle id, photo and
     discipline progress stay. Without this, editing dropped the progress and
     the next publish saved every mod a second time, each locked for 30 days
     (QA 2026-12-27). Returns { draft, savedMods }; never mutates its argument. */
  function rebaseForEdit(draft) {
    var d = JSON.parse(serialize(draft));
    var P = d.publish;
    if (P && P.modsDone > 0) {
      var seen = 0, dropped = 0;
      d.mods = (d.mods || []).filter(function (m) {
        if (!(m && m.part && String(m.part).trim())) return true;   // unfinished rows stay editable
        seen++;
        if (seen <= P.modsDone) { dropped++; return false; }
        return true;
      });
      P.modsSaved = (P.modsSaved || 0) + dropped;
      P.modsDone = 0;
    }
    return { draft: d, savedMods: (P && P.modsSaved) || 0 };
  }

  /* A database or network refusal in plain words. The raw message goes to the
     console for whoever debugs it, never to the member. */
  function plainError(error) {
    var m = (error && error.message) || String(error || '');
    try { root.console.warn('[bb-draft] refused:', m); } catch (e) {}
    if (/BLOCKED_WORDS/.test(m)) return 'please remove the offensive language';
    if (/text_len|too long/i.test(m)) return 'one of its fields is too long';
    if (/rate_limited/.test(m)) return 'too many saves at once, wait a minute';
    if (/authentication required|JWT|not authenticated/i.test(m)) return 'your sign-in has expired, sign in again';
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) return 'no connection, check your signal';
    return 'something went wrong on our side';
  }

  function relativeTime(ts, now) {
    now = now || Date.now();
    var s = Math.max(0, Math.round((now - ts) / 1000));
    if (!isFinite(s)) return 'earlier';
    if (s < 60) return 'a moment ago';
    var m = Math.round(s / 60); if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    var h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    var dd = Math.round(h / 24); if (dd < 7) return dd === 1 ? 'yesterday' : dd + ' days ago';
    var w = Math.round(dd / 7); return w === 1 ? 'last week' : w + ' weeks ago';
  }

  /* ---- browser-only helpers ---- */

  /* Downscale an image (data URL) to JPEG with longest side <= maxSide. Resolves
     with the new data URL, or the original if the browser cannot decode it. */
  function downscaleDataUrl(src, maxSide, quality) {
    return new Promise(function (ok) {
      var img = new root.Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight;
          var k = Math.min(1, (maxSide || PHOTO_MAX) / Math.max(w, h));
          var c = root.document.createElement('canvas');
          c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);   // PNG transparency -> black, not JPEG grey
          ctx.drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', quality || JPEG_Q));
        } catch (e) { ok(src); }
      };
      img.onerror = function () { ok(src); };
      img.src = src;
    });
  }

  function fileToDataUrl(file) {
    return new Promise(function (ok, no) {
      var r = new root.FileReader();
      r.onload = function (e) { ok(e.target.result); };
      r.onerror = function () { no(r.error); };
      r.readAsDataURL(file);
    });
  }

  function downscaleFile(file, maxSide) {
    return fileToDataUrl(file).then(function (u) { return downscaleDataUrl(u, maxSide || PHOTO_MAX, JPEG_Q); });
  }

  /* data: URL -> Blob without fetch() (the production CSP connect-src does not
     allow data: URLs, so fetch(dataUrl) would be blocked). */
  function dataUrlToBlob(u) {
    var m = /^data:([^;,]+)?(;base64)?,(.*)$/.exec(u || '');
    if (!m) throw new Error('bad data url');
    var type = m[1] || 'application/octet-stream';
    var bin = m[2] ? root.atob(m[3]) : decodeURIComponent(m[3]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new root.Blob([arr], { type: type });
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/&|\band\b|\//g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }

  /* Publish the draft for a signed-in user. Mirrors vehicle/new.html (create_vehicle
     RPC + images bucket + primary_photo) and vehicle/mod/new.html (modifications
     insert). Progress is written back into the draft after every step, so a retry
     never creates a second vehicle or a duplicate mod. Resolves { vehicleId,
     photoSkipped }; rejects with an Error whose .step names the failed step.
     opts.skipPhoto publishes without the profile photo. opts.existingVehicle
     ({id, primary_photo}) adds to a vehicle the account already has.
     The discipline step (vehicle_disciplines) runs after the vehicle and before
     the photo and mods; it is best-effort and never rejects the publish. */
  function publish(sb, user, draft, onProgress, opts) {
    opts = opts || {};
    var say = onProgress || function () {};
    var d = draft;
    d.publish = d.publish || {};
    var P = d.publish;
    function persist() { writeRaw(d); }
    function fail(step, msg) { var e = new Error(msg); e.step = step; throw e; }

    /* Primary build discipline. Skipped when the draft has none, when a
       previous attempt already finished it, or when the vehicle already has a
       primary (existing-vehicle branch: never overwrite the owner's choice).
       Any failure is logged and swallowed so the photo and mods still publish. */
    function linkDiscipline(vid) {
      var slug = d.vehicle && d.vehicle.discipline;
      if (!slug || P.disciplineDone) return Promise.resolve();
      function done() { P.disciplineDone = true; persist(); }
      return Promise.resolve().then(function () {
        return sb.from('vehicle_disciplines').select('discipline_id').eq('vehicle_id', vid).eq('is_primary', true).limit(1);
      }).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        if (r.data && r.data.length) return done();
        return Promise.resolve(sb.from('disciplines').select('id').eq('slug', slug).limit(1)).then(function (r2) {
          if (r2.error) throw new Error(r2.error.message);
          if (!r2.data || !r2.data.length) throw new Error('unknown discipline ' + slug);
          return Promise.resolve(sb.from('vehicle_disciplines').insert({ vehicle_id: vid, discipline_id: r2.data[0].id, is_primary: true })).then(function (r3) {
            if (r3.error && r3.error.code !== '23505') throw new Error(r3.error.message);   // 23505 = already linked
            done();
          });
        });
      }).catch(function (e) {
        try { root.console.warn('[bb-draft] build discipline not saved:', e && e.message ? e.message : e); } catch (_) {}
      });
    }

    return Promise.resolve().then(function () {
      if (P.vehicleId) return { id: P.vehicleId, primary_photo: P.hadPhoto ? 'x' : null };
      if (opts.existingVehicle) {
        P.vehicleId = opts.existingVehicle.id; P.hadPhoto = !!opts.existingVehicle.primary_photo; persist();
        return opts.existingVehicle;
      }
      if (!hasVehicle(d)) fail('vehicle', 'Your build needs a year, make and model before it can be published.');
      say('Creating your vehicle profile...');
      var v = d.vehicle;
      var slug = (v.year + '-' + v.make + '-' + v.model + '-' + Date.now().toString(36)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      P.key = P.key || root.crypto.randomUUID();
      persist();
      return sb.rpc('create_vehicle', {
        p_year: String(v.year), p_make: v.make, p_model: v.model,
        p_trim: v.trim || null, p_color: v.color || null, p_nickname: null,
        p_slug: slug, p_idempotency_key: P.key
      }).then(function (r) {
        if (r.error && !/vehicle_cap_reached/.test(r.error.message)) fail('vehicle', 'Your vehicle could not be saved: ' + plainError(r.error) + '.');
        if (r.error) fail('vehicle', /vehicle_cap_reached/.test(r.error.message)
          ? 'Your account already has its vehicle profile. Additional vehicle profiles are coming soon.'
          : r.error.message);
        P.vehicleId = r.data.id; P.hadPhoto = false; persist();
        funnel('vehicle_published');
        if (!v.vin) return r.data;
        // Optional extra: a VIN that cannot be saved never blocks the build.
        return sb.rpc('set_vehicle_vin', { p_vehicle_id: r.data.id, p_vin: v.vin })
          .then(function () { return r.data; }, function () { return r.data; });
      });
    }).then(function (vehicle) {
      return linkDiscipline(vehicle.id).then(function () { return vehicle; });
    }).then(function (vehicle) {
      var vid = vehicle.id;
      var photoSkipped = false;
      var photoStep = Promise.resolve();
      if (!P.photoDone && d.photo && d.photo.dataUrl && !opts.skipPhoto && !P.hadPhoto) {
        say('Uploading your profile photo...');
        var blob;
        try { blob = dataUrlToBlob(d.photo.dataUrl); } catch (e) { fail('photo', 'Your saved photo could not be read.'); }
        var type = blob.type || 'image/jpeg';
        var ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
        // Same path pattern as vehicle/new.html. If storage policy rejects it
        // (policy in repo migrations scopes the 2nd folder to the user id),
        // retry under vehicles/<uid>/ which that policy allows.
        // vehicles/<uid>/ is the path production storage RLS accepts (verified live 2026-10-23);
        // the vehicle-id path is kept only as a fallback in case the policy changes.
        var paths = ['vehicles/' + user.id + '/' + vid + '-0.' + ext, 'vehicles/' + vid + '/0.' + ext];
        var tryUpload = function (i) {
          return sb.storage.from('images').upload(paths[i], blob, { contentType: type, upsert: true }).then(function (r) {
            if (!r.error) return paths[i];
            if (i + 1 < paths.length) return tryUpload(i + 1);
            fail('photo', 'Your profile photo could not be uploaded: ' + plainError(r.error) + '.');
          });
        };
        photoStep = tryUpload(0).then(function (path) {
          var url = sb.storage.from('images').getPublicUrl(path).data.publicUrl;
          return sb.from('vehicles').update({ primary_photo: url }).eq('id', vid).then(function (r) {
            if (r.error) fail('photo', 'Your profile photo could not be saved: ' + plainError(r.error) + '.');
            P.photoDone = true; persist();
          });
        });
      } else if (d.photo && opts.skipPhoto) { photoSkipped = true; }

      return photoStep.then(function () {
        var mods = publishableMods(d);
        if (!mods.length) return null;
        return sb.from('mod_categories').select('name').then(function (r) { return (r && r.data) || []; }, function () { return []; });
      }).then(function (cats) {
        var mods = publishableMods(d);
        var byNorm = {};
        (cats || []).forEach(function (c) { byNorm[norm(c.name)] = c.name; });
        P.modsDone = P.modsDone || 0;
        var chain = Promise.resolve();
        mods.forEach(function (m, i) {
          chain = chain.then(function () {
            if (i < P.modsDone) return;
            say('Adding mod ' + (i + 1) + ' of ' + mods.length + '...');
            var cat = m.category || 'Other';
            return sb.from('modifications').insert({
              vehicle_id: vid,
              category: byNorm[norm(cat)] || cat,
              brand: (m.brand && String(m.brand).trim()) || null,
              product_name: String(m.part).trim(),
              part_number: null,
              notes: (m.notes && String(m.notes).trim()) || null,
              installer_name: (m.installer && String(m.installer).trim()) || null,
              installer_location: (m.shopLocation && String(m.shopLocation).trim()) || null
            }).then(function (r) {
              if (r.error) fail('mods', 'Your mod "' + String(m.part).trim().slice(0, 60) + '" could not be saved: ' + plainError(r.error) + '.');
              P.modsDone = i + 1; persist();
            });
          });
        });
        return chain;
      }).then(function () { return { vehicleId: vid, photoSkipped: photoSkipped, hasPhoto: !!(P.photoDone || P.hadPhoto) }; });
    });
  }

  var api = {
    KEY: KEY, MAX_CHARS: MAX_CHARS, DISCIPLINES: DISCIPLINES, disciplineName: disciplineName, PHOTO_MAX: PHOTO_MAX, PHOTO_FALLBACK_MAX: PHOTO_FALLBACK_MAX, JPEG_Q: JPEG_Q,
    read: read, save: save, writeRaw: writeRaw, clear: clear, fit: fit, serialize: serialize,
    cleanVin: cleanVin, vinProblem: vinProblem, hasVehicle: hasVehicle, hasContent: hasContent, publishableMods: publishableMods, relativeTime: relativeTime,
    rebaseForEdit: rebaseForEdit, plainError: plainError,
    downscaleDataUrl: downscaleDataUrl, downscaleFile: downscaleFile, dataUrlToBlob: dataUrlToBlob,
    publish: publish, _norm: norm
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BBDraft = api;
})(typeof window !== 'undefined' ? window : globalThis);
