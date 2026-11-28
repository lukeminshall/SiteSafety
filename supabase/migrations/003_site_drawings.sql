-- 003: site drawings.
-- Each site can carry its own drawing (the customer's floor plan). Areas are
-- marked on it as rectangles, on a grid 100 wide and plan_h high, where plan_h
-- follows the drawing's proportions. The drawing is stored inline as a data URL
-- (PNG, JPEG, WebP or SVG, up to about 3 MB), or as a URL to a hosted file.

alter table public.sites add column plan_image text;

create or replace function public.set_site_drawing(p_site uuid, p_image text, p_h numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_role(public.site_org(p_site), array['admin','manager']);
  if p_image is not null then
    if length(p_image) > 4200000 then raise exception 'drawing-too-large'; end if;
    if not (p_image ~ '^data:image/(png|jpeg|webp|svg\+xml);base64,' or p_image ~ '^https://' or p_image ~ '^/plans/') then
      raise exception 'drawing-format';
    end if;
  end if;
  if p_h < 10 or p_h > 300 then raise exception 'bad-plan'; end if;
  update public.sites set plan_image = p_image, plan_w = 100, plan_h = round(p_h) where id = p_site;
  perform public.log_event(public.site_org(p_site), p_site, case when p_image is null then 'Site drawing removed' else 'Site drawing updated' end);
end $$;

-- Take an area off the drawing. The zone itself stays, so permits and reports
-- that name it keep their history.
create or replace function public.clear_zone_area(p_zone uuid) returns void
language plpgsql security definer set search_path = public as $$
declare z public.zones;
begin
  select * into z from public.zones where id = p_zone;
  if not found then raise exception 'not-found'; end if;
  perform public.require_role(z.org_id, array['admin','manager']);
  update public.zones set x = null, y = null, w = null, h = null where id = p_zone;
end $$;

revoke execute on function public.set_site_drawing(uuid,text,numeric) from public, anon;
grant execute on function public.set_site_drawing(uuid,text,numeric) to authenticated;
revoke execute on function public.clear_zone_area(uuid) from public, anon;
grant execute on function public.clear_zone_area(uuid) to authenticated;
