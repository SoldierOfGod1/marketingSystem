/**
 * Google Maps Platform — Local SEO layer.
 * Real: Geocoding API. Mock: fixed Toronto coordinates + synthetic local rank.
 */
import { BaseProvider } from "../base.js";
import { config } from "../../config.js";

export interface GeocodeInput {
  address: string;
}

export interface LocalRankInput {
  keyword: string;
}

export class GoogleMapsProvider extends BaseProvider {
  constructor() {
    super({ key: "googleMaps", name: "Google Maps Platform", layer: "seo" });
  }

  get configured(): boolean {
    return Boolean(config.googleMapsApiKey);
  }
  protected get missingDetail(): string {
    return "Set GOOGLE_MAPS_API_KEY for live geocoding/place data.";
  }

  async geocode(input: GeocodeInput) {
    return this.call<{ lat: number; lng: number; formatted: string }>(
      "geocode",
      async () => {
        const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(input.address)}&key=${config.googleMapsApiKey}`;
        const res = await this.http<{
          results: Array<{ geometry: { location: { lat: number; lng: number } }; formatted_address: string }>;
        }>(url);
        const top = res.results[0];
        return {
          data: {
            lat: top?.geometry.location.lat ?? 0,
            lng: top?.geometry.location.lng ?? 0,
            formatted: top?.formatted_address ?? input.address,
          },
        };
      },
      () => ({ data: { lat: 43.6532, lng: -79.3832, formatted: "Toronto, ON, Canada" } }),
    );
  }

  async localRank(input: LocalRankInput) {
    // True rank tracking needs a grid of geo-queries; mock returns a fixed position.
    return this.call<{ keyword: string; position: number; competitors: number }>(
      "localRank",
      async () => ({ data: { keyword: input.keyword, position: 3, competitors: 14 } }),
      () => ({ data: { keyword: input.keyword, position: 3, competitors: 14 } }),
    );
  }
}
