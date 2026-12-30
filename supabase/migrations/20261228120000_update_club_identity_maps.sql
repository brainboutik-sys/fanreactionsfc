-- Update frfc_club_identity club maps to match js/lib/club-slugs.js.
-- Not applied by the app or by CI. Run this file in the Supabase SQL
-- editor (project ref dsxijgrpxsfywxuffbmt) after merge if peer rank
-- should recognise 1. FC Köln, Hamburger SV, and Schalke 04.
--
-- Do not edit 20261123084428_creator_peer_rank.sql: that file is already
-- applied. This replacement keeps the same function signature.
--
-- Rollback restores the maps from 20261123084428_creator_peer_rank.sql.

-- Display name, slug, and casing collapse to one club. The JSON maps
-- are the same objects as js/lib/club-slugs.js.
create or replace function public.frfc_club_identity(p_team text)
returns table (slug text, label text)
language plpgsql
immutable
security invoker
set search_path = public
as $$
declare
  raw text := btrim(coalesce(p_team, ''));
  slugged text;
  display text;
  -- peer-rank-overrides:start
  overrides jsonb := $overrides${"Man United":"manchester-united","Man City":"manchester-city","Nottm Forest":"nottingham-forest","Oxford Utd":"oxford-united","Sheffield Utd":"sheffield-united","Sheffield Wed":"sheffield-wednesday","West Brom":"west-bromwich-albion","Multi-Club / Other":"multi-club"}$overrides$::jsonb;
  -- peer-rank-overrides:end
  -- peer-rank-aliases:start
  aliases jsonb := $aliases${"man-united":"Man United","man-utd":"Man United","manutd":"Man United","manchester-united":"Man United","man-city":"Man City","manchester-city":"Man City","nottm-forest":"Nottm Forest","nottingham-forest":"Nottm Forest","notts-forest":"Nottm Forest","oxford-utd":"Oxford Utd","oxford-united":"Oxford Utd","sheffield-utd":"Sheffield Utd","sheffield-united":"Sheffield Utd","sheffield-wed":"Sheffield Wed","sheffield-wednesday":"Sheffield Wed","west-brom":"West Brom","west-bromwich-albion":"West Brom","psg":"PSG","paris-saint-germain":"PSG","koln":"1. FC Köln","cologne":"1. FC Köln","fc-koln":"1. FC Köln","1-fc-koln":"1. FC Köln","hsv":"Hamburger SV","hamburg":"Hamburger SV","schalke":"Schalke 04","multi-club":"Multi-Club / Other","multi-club-other":"Multi-Club / Other"}$aliases$::jsonb;
  -- peer-rank-aliases:end
  -- peer-rank-names:start
  names jsonb := $names$["Arsenal","Aston Villa","Bournemouth","Brentford","Brighton","Chelsea","Coventry","Crystal Palace","Everton","Fulham","Hull City","Ipswich","Leeds United","Liverpool","Man City","Man United","Newcastle","Nottm Forest","Sunderland","Tottenham","Birmingham","Blackburn","Bristol City","Burnley","Charlton","Derby","Leicester","Middlesbrough","Millwall","Norwich","Oxford Utd","Portsmouth","Preston","QPR","Sheffield Utd","Sheffield Wed","Southampton","Stoke","Swansea","Watford","West Brom","West Ham","Wolves","Wrexham","Luton","Barcelona","Real Madrid","Atletico Madrid","Sevilla","Real Betis","Real Sociedad","Villarreal","Athletic Bilbao","Valencia","Celta Vigo","Espanyol","Getafe","Osasuna","Mallorca","Rayo Vallecano","Girona","Las Palmas","Alaves","Valladolid","Leganes","Juventus","AC Milan","Inter Milan","Napoli","Roma","Lazio","Atalanta","Fiorentina","Bologna","Torino","Udinese","Monza","Empoli","Genoa","Cagliari","Lecce","Hellas Verona","Parma","Venezia","Como","Bayern Munich","Borussia Dortmund","RB Leipzig","Bayer Leverkusen","Union Berlin","Freiburg","Eintracht Frankfurt","Wolfsburg","Mainz","Borussia Monchengladbach","Hoffenheim","Werder Bremen","Augsburg","Bochum","Heidenheim","Stuttgart","Holstein Kiel","St. Pauli","1. FC Köln","Hamburger SV","Schalke 04","PSG","Marseille","Lyon","Monaco","Lille","Nice","Rennes","Lens","Strasbourg","Nantes","Montpellier","Toulouse","Brest","Reims","Le Havre","Auxerre","Angers","Saint-Etienne","Multi-Club / Other"]$names$::jsonb;
  -- peer-rank-names:end
begin
  if raw = '' then
    slug := '';
    label := '';
    return next;
    return;
  end if;

  select value into display
  from jsonb_array_elements_text(names) as value
  where lower(value) = lower(raw)
  limit 1;
  if display is not null then
    slug := coalesce(overrides ->> display, trim(both '-' from regexp_replace(lower(display), '[^a-z0-9]+', '-', 'g')));
    label := display;
    return next;
    return;
  end if;

  slugged := trim(both '-' from regexp_replace(lower(raw), '[^a-z0-9]+', '-', 'g'));
  if slugged = '' then
    slug := '';
    label := '';
    return next;
    return;
  end if;

  display := aliases ->> slugged;
  if display is not null then
    slug := coalesce(overrides ->> display, trim(both '-' from regexp_replace(lower(display), '[^a-z0-9]+', '-', 'g')));
    label := display;
    return next;
    return;
  end if;

  select o.key into display
  from jsonb_each_text(overrides) as o
  where o.value = slugged
  limit 1;
  if display is not null then
    slug := slugged;
    label := display;
    return next;
    return;
  end if;

  select value into display
  from jsonb_array_elements_text(names) as value
  where trim(both '-' from regexp_replace(lower(value), '[^a-z0-9]+', '-', 'g')) = slugged
  limit 1;
  if display is not null then
    slug := coalesce(overrides ->> display, slugged);
    label := display;
    return next;
    return;
  end if;

  slug := slugged;
  label := raw;
  return next;
end;
$$;

revoke all on function public.frfc_club_identity(text) from public;
grant execute on function public.frfc_club_identity(text) to anon, authenticated, service_role;

comment on function public.frfc_club_identity(text) is
  'Canonical club slug and display label. Display name, slug, and casing are one club. Mirrors js/lib/club-slugs.js.';

