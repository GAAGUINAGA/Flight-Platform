// GENERADO por scripts/gen-contract-schemas.cjs desde contracts/mobile/mobile-bff-openapi.yaml. No editar a mano: una prueba exige que coincida con el contrato.
export const CONTRACT_SCHEMAS: { components: { schemas: Record<string, unknown> } } = {
 "components": {
  "schemas": {
   "IataCode": {
    "type": "string",
    "pattern": "^[A-Z]{3}$",
    "description": "Código IATA de aeropuerto"
   },
   "CurrencyCode": {
    "type": "string",
    "pattern": "^[A-Z]{3}$",
    "description": "Moneda ISO 4217 (tres letras mayúsculas)"
   },
   "Amount": {
    "type": "string",
    "pattern": "^[0-9]{1,12}(\\.[0-9]{1,4})?$",
    "description": "Importe decimal sin signo ni separador de miles (el contrato v2 del Gateway lo declara «string decimal»; aquí se fija su forma)"
   },
   "CalendarDate": {
    "type": "string",
    "format": "date",
    "pattern": "^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
    "description": "Fecha AAAA-MM-DD (2000 a 2099)"
   },
   "Timestamp": {
    "type": "string",
    "format": "date-time",
    "pattern": "^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,7})?(Z|[+-](0[0-9]|1[0-3]):[0-5][0-9]|[+-]14:00)$",
    "description": "RFC 3339 con `T` y `Z` en mayúscula, desfase obligatorio (como mucho ±14:00), sin segundo intercalar y con hasta 7 decimales: es lo que lee .NET (`DateTimeOffset`)"
   },
   "FlightNumber": {
    "type": "string",
    "pattern": "^[A-Z0-9]{2,3}[0-9]{1,4}$",
    "description": "Número de vuelo (aerolínea y número)"
   },
   "CarrierCode": {
    "type": "string",
    "pattern": "^[A-Z0-9]{2,3}$",
    "description": "Código de aerolínea IATA (2) u OACI (3)"
   },
   "Identifier": {
    "type": "string",
    "minLength": 1,
    "maxLength": 200,
    "description": "Identificador opaco del Gateway"
   },
   "Label": {
    "type": "string",
    "maxLength": 120,
    "description": "Texto corto para mostrar"
   },
   "Health": {
    "type": "object",
    "required": [
     "bff"
    ],
    "additionalProperties": false,
    "properties": {
     "bff": {
      "type": "string",
      "enum": [
       "UP"
      ]
     },
     "gateway": {
      "type": "string",
      "enum": [
       "UP",
       "WARMING"
      ],
      "description": "Solo con `deep=1`"
     }
    }
   },
   "PublicConfig": {
    "type": "object",
    "required": [
     "minAppVersion",
     "envName",
     "checkIn",
     "testPaymentScenarios"
    ],
    "additionalProperties": false,
    "properties": {
     "minAppVersion": {
      "type": "string",
      "maxLength": 32
     },
     "envName": {
      "type": "string",
      "maxLength": 32
     },
     "checkIn": {
      "type": "object",
      "required": [
       "openHours",
       "closeMinutes"
      ],
      "additionalProperties": false,
      "properties": {
       "openHours": {
        "type": "integer",
        "minimum": 0,
        "maximum": 720
       },
       "closeMinutes": {
        "type": "integer",
        "minimum": 0,
        "maximum": 10080
       }
      }
     },
     "testPaymentScenarios": {
      "type": "boolean",
      "description": "Siempre false en producción"
     }
    }
   },
   "Me": {
    "type": "object",
    "required": [
     "userId",
     "emailVerified",
     "name"
    ],
    "additionalProperties": false,
    "properties": {
     "userId": {
      "type": "string",
      "maxLength": 128
     },
     "emailVerified": {
      "type": "boolean"
     },
     "name": {
      "type": "string",
      "nullable": true,
      "maxLength": 200
     }
    }
   },
   "PassengerCounts": {
    "type": "object",
    "required": [
     "adults"
    ],
    "additionalProperties": false,
    "properties": {
     "adults": {
      "type": "integer",
      "minimum": 1,
      "maximum": 9
     },
     "youths": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9
     },
     "children": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9
     },
     "infants": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9
     }
    }
   },
   "Airport": {
    "type": "object",
    "required": [
     "iata",
     "city",
     "name",
     "country",
     "zone"
    ],
    "additionalProperties": false,
    "properties": {
     "iata": {
      "$ref": "#/components/schemas/IataCode"
     },
     "city": {
      "type": "string",
      "maxLength": 120
     },
     "name": {
      "type": "string",
      "maxLength": 200
     },
     "country": {
      "type": "string",
      "maxLength": 120
     },
     "zone": {
      "type": "string",
      "maxLength": 64,
      "description": "Zona horaria IANA del aeropuerto (America/Guayaquil, Pacific/Galapagos…)"
     }
    }
   },
   "Airports": {
    "type": "object",
    "required": [
     "airports"
    ],
    "additionalProperties": false,
    "properties": {
     "airports": {
      "type": "array",
      "maxItems": 500,
      "items": {
       "$ref": "#/components/schemas/Airport"
      }
     }
    }
   },
   "SearchRequest": {
    "type": "object",
    "required": [
     "itineraries",
     "passengers"
    ],
    "additionalProperties": false,
    "properties": {
     "itineraries": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "items": {
       "type": "object",
       "required": [
        "origin",
        "destination",
        "departureDate"
       ],
       "additionalProperties": false,
       "properties": {
        "origin": {
         "$ref": "#/components/schemas/IataCode"
        },
        "destination": {
         "$ref": "#/components/schemas/IataCode"
        },
        "departureDate": {
         "type": "string",
         "format": "date",
         "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
        }
       }
      }
     },
     "passengers": {
      "$ref": "#/components/schemas/PassengerCounts"
     }
    }
   },
   "Money": {
    "type": "object",
    "required": [
     "currency",
     "total"
    ],
    "additionalProperties": false,
    "properties": {
     "currency": {
      "$ref": "#/components/schemas/CurrencyCode"
     },
     "total": {
      "$ref": "#/components/schemas/Amount"
     }
    }
   },
   "SearchResponse": {
    "type": "object",
    "required": [
     "totalOffers",
     "offers"
    ],
    "additionalProperties": false,
    "properties": {
     "totalOffers": {
      "type": "integer",
      "minimum": 0,
      "maximum": 10000
     },
     "offers": {
      "type": "array",
      "maxItems": 10000,
      "items": {
       "$ref": "#/components/schemas/Offer"
      }
     }
    }
   },
   "Offer": {
    "type": "object",
    "required": [
     "offerId",
     "airline",
     "itineraries",
     "grandTotal"
    ],
    "additionalProperties": false,
    "properties": {
     "offerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "airline": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
       "code": {
        "$ref": "#/components/schemas/CarrierCode"
       },
       "name": {
        "$ref": "#/components/schemas/Label"
       }
      }
     },
     "grandTotal": {
      "$ref": "#/components/schemas/Money"
     },
     "itineraries": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/Itinerary"
      }
     }
    }
   },
   "Itinerary": {
    "type": "object",
    "required": [
     "itineraryId",
     "totalDurationMinutes",
     "stopsCount",
     "segments",
     "pricingOptions"
    ],
    "additionalProperties": false,
    "properties": {
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "totalDurationMinutes": {
      "type": "integer",
      "minimum": 0,
      "maximum": 100000
     },
     "stopsCount": {
      "type": "integer",
      "minimum": 0,
      "maximum": 10
     },
     "segments": {
      "type": "array",
      "minItems": 1,
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/Segment"
      }
     },
     "pricingOptions": {
      "type": "array",
      "minItems": 1,
      "maxItems": 8,
      "items": {
       "$ref": "#/components/schemas/CabinPricing"
      }
     }
    }
   },
   "Segment": {
    "type": "object",
    "required": [
     "segmentId",
     "flightNumber",
     "departure",
     "arrival",
     "marketingCarrier",
     "operatingCarrier"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "flightNumber": {
      "$ref": "#/components/schemas/FlightNumber"
     },
     "departure": {
      "$ref": "#/components/schemas/Endpoint"
     },
     "arrival": {
      "$ref": "#/components/schemas/Endpoint"
     },
     "layoverMinutes": {
      "type": "integer",
      "nullable": true,
      "minimum": 0,
      "maximum": 100000
     },
     "marketingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     },
     "operatingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     },
     "aircraft": {
      "type": "string",
      "nullable": true,
      "maxLength": 60
     },
     "durationMinutes": {
      "type": "integer",
      "nullable": true,
      "minimum": 0,
      "maximum": 100000
     },
     "status": {
      "type": "string",
      "nullable": true,
      "enum": [
       "SCHEDULED",
       "BOARDING",
       "DEPARTED",
       "DELAYED",
       "ARRIVED",
       "CANCELLED",
       "DIVERTED",
       null
      ]
     }
    }
   },
   "Endpoint": {
    "type": "object",
    "required": [
     "iataCode",
     "at"
    ],
    "additionalProperties": false,
    "properties": {
     "iataCode": {
      "$ref": "#/components/schemas/IataCode"
     },
     "at": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "terminal": {
      "type": "string",
      "nullable": true,
      "maxLength": 60
     }
    }
   },
   "CabinPricing": {
    "type": "object",
    "required": [
     "cabinClass",
     "fareBrand",
     "availableSeats",
     "fareRules",
     "baggageAllowance",
     "pricePerPassengerType"
    ],
    "additionalProperties": false,
    "properties": {
     "cabinClass": {
      "type": "string",
      "enum": [
       "ECONOMY",
       "PREMIUM_ECONOMY",
       "BUSINESS",
       "FIRST"
      ]
     },
     "fareBrand": {
      "type": "string",
      "minLength": 1,
      "maxLength": 60
     },
     "availableSeats": {
      "type": "integer",
      "minimum": 0,
      "maximum": 1000
     },
     "fareRules": {
      "type": "object",
      "required": [
       "isRefundable",
       "isChangeable"
      ],
      "additionalProperties": false,
      "properties": {
       "isRefundable": {
        "type": "boolean"
       },
       "isChangeable": {
        "type": "boolean"
       }
      }
     },
     "baggageAllowance": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
       "personalItemIncluded": {
        "type": "boolean"
       },
       "carryOnIncluded": {
        "type": "integer",
        "minimum": 0,
        "maximum": 20
       },
       "checkedBaggageIncluded": {
        "type": "integer",
        "minimum": 0,
        "maximum": 20
       }
      }
     },
     "extraCheckedBaggagePrice": {
      "$ref": "#/components/schemas/Money"
     },
     "pricePerPassengerType": {
      "type": "array",
      "maxItems": 4,
      "items": {
       "type": "object",
       "required": [
        "passengerType",
        "price"
       ],
       "additionalProperties": false,
       "properties": {
        "passengerType": {
         "type": "string",
         "enum": [
          "ADULT",
          "YOUTH",
          "CHILD",
          "INFANT"
         ]
        },
        "price": {
         "$ref": "#/components/schemas/Money"
        }
       }
      }
     }
    }
   },
   "FlightStatus": {
    "type": "object",
    "required": [
     "flightNumber",
     "date",
     "marketingCarrier",
     "operatingCarrier",
     "departure",
     "arrival",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "flightNumber": {
      "$ref": "#/components/schemas/FlightNumber"
     },
     "date": {
      "$ref": "#/components/schemas/CalendarDate"
     },
     "marketingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     },
     "operatingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     },
     "aircraft": {
      "type": "string",
      "nullable": true,
      "maxLength": 60
     },
     "status": {
      "type": "string",
      "enum": [
       "SCHEDULED",
       "BOARDING",
       "DEPARTED",
       "DELAYED",
       "ARRIVED",
       "CANCELLED",
       "DIVERTED"
      ]
     },
     "delayMinutes": {
      "type": "integer",
      "nullable": true,
      "minimum": -1440,
      "maximum": 10080,
      "description": "Minutos de retraso (negativo = adelantado); fuera de ±1 semana no es un dato creíble"
     },
     "updatedAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "departure": {
      "$ref": "#/components/schemas/StatusEndpoint"
     },
     "arrival": {
      "$ref": "#/components/schemas/StatusEndpoint"
     }
    }
   },
   "StatusEndpoint": {
    "type": "object",
    "required": [
     "iataCode",
     "scheduledAt"
    ],
    "additionalProperties": false,
    "properties": {
     "iataCode": {
      "$ref": "#/components/schemas/IataCode"
     },
     "terminal": {
      "type": "string",
      "nullable": true,
      "maxLength": 60
     },
     "gate": {
      "type": "string",
      "nullable": true,
      "maxLength": 60
     },
     "scheduledAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "estimatedAt": {
      "type": "string",
      "format": "date-time",
      "nullable": true,
      "pattern": "^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,7})?(Z|[+-](0[0-9]|1[0-3]):[0-5][0-9]|[+-]14:00)$"
     },
     "actualAt": {
      "type": "string",
      "format": "date-time",
      "nullable": true,
      "pattern": "^20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,7})?(Z|[+-](0[0-9]|1[0-3]):[0-5][0-9]|[+-]14:00)$"
     }
    }
   },
   "ValidatePassengersRequest": {
    "type": "object",
    "required": [
     "passengers",
     "expected"
    ],
    "additionalProperties": false,
    "properties": {
     "passengers": {
      "type": "array",
      "minItems": 1,
      "maxItems": 9,
      "items": {
       "type": "object",
       "required": [
        "passengerId",
        "passengerType",
        "birthDate"
       ],
       "additionalProperties": false,
       "properties": {
        "passengerId": {
         "type": "string",
         "maxLength": 128
        },
        "passengerType": {
         "type": "string",
         "enum": [
          "ADULT",
          "YOUTH",
          "CHILD",
          "INFANT"
         ]
        },
        "associatedAdultId": {
         "type": "string",
         "nullable": true,
         "maxLength": 128
        },
        "firstName": {
         "type": "string",
         "maxLength": 200
        },
        "lastName": {
         "type": "string",
         "maxLength": 200
        },
        "documentNumber": {
         "type": "string",
         "maxLength": 200
        },
        "nationality": {
         "type": "string",
         "maxLength": 200
        },
        "documentExpiryDate": {
         "type": "string",
         "nullable": true,
         "maxLength": 200
        },
        "birthDate": {
         "type": "string",
         "maxLength": 200
        },
        "gender": {
         "type": "string",
         "maxLength": 200
        },
        "contact": {
         "type": "object",
         "additionalProperties": false,
         "properties": {
          "email": {
           "type": "string",
           "maxLength": 200
          },
          "phone": {
           "type": "string",
           "maxLength": 200
          }
         }
        },
        "assignedSeats": {
         "type": "array",
         "nullable": true,
         "maxItems": 18,
         "items": {
          "type": "object",
          "required": [
           "segmentId",
           "seatNumber"
          ],
          "additionalProperties": false,
          "properties": {
           "segmentId": {
            "type": "string",
            "maxLength": 128
           },
           "seatNumber": {
            "type": "string",
            "pattern": "^[0-9]{1,3}[A-Z]$"
           }
          }
         }
        }
       }
      }
     },
     "expected": {
      "$ref": "#/components/schemas/PassengerCounts"
     }
    }
   },
   "ValidatePassengersResponse": {
    "type": "object",
    "required": [
     "valid",
     "fields"
    ],
    "additionalProperties": false,
    "properties": {
     "valid": {
      "type": "boolean"
     },
     "fields": {
      "type": "array",
      "maxItems": 100,
      "items": {
       "$ref": "#/components/schemas/FieldError"
      }
     }
    }
   },
   "FieldError": {
    "type": "object",
    "required": [
     "path",
     "field",
     "uiField"
    ],
    "additionalProperties": false,
    "properties": {
     "path": {
      "type": "string",
      "maxLength": 200,
      "description": "Nombre original, por ejemplo `passengers.1.contact.email`"
     },
     "passengerIndex": {
      "type": "integer",
      "nullable": true,
      "minimum": 0,
      "maximum": 99
     },
     "passengerId": {
      "type": "string",
      "nullable": true,
      "maxLength": 200
     },
     "field": {
      "type": "string",
      "maxLength": 200
     },
     "uiField": {
      "type": "string",
      "maxLength": 200
     },
     "itemIndex": {
      "type": "integer",
      "nullable": true,
      "minimum": 0,
      "maximum": 99
     },
     "reason": {
      "type": "string",
      "nullable": true,
      "enum": [
       "REQUIRED",
       "INVALID_FORMAT",
       "OUT_OF_RANGE",
       "AGE_NOT_ALLOWED_FOR_TYPE",
       "DUPLICATED",
       "INCONSISTENT"
      ]
     },
     "message": {
      "type": "string",
      "maxLength": 500,
      "description": "Texto en español de las reglas compartidas (solo en E24)"
     }
    }
   },
   "ErrorEnvelope": {
    "type": "object",
    "required": [
     "error"
    ],
    "additionalProperties": false,
    "properties": {
     "error": {
      "type": "object",
      "required": [
       "code",
       "category",
       "message",
       "retryable",
       "correlationId",
       "fields"
      ],
      "additionalProperties": false,
      "properties": {
       "code": {
        "type": "string",
        "maxLength": 64
       },
       "category": {
        "type": "string",
        "enum": [
         "VALIDATION",
         "UNAUTHENTICATED",
         "FORBIDDEN",
         "NOT_FOUND",
         "CONFLICT",
         "GONE",
         "UNPROCESSABLE",
         "RATE_LIMITED",
         "UNAVAILABLE",
         "INTERNAL"
        ]
       },
       "message": {
        "type": "string",
        "maxLength": 500
       },
       "retryable": {
        "type": "boolean"
       },
       "retryAfterSeconds": {
        "type": "integer",
        "nullable": true,
        "minimum": 1,
        "maximum": 3600,
        "description": "Segundos de espera sugeridos; el BFF solo lo envía si el Retry-After del Gateway es un número o una fecha HTTP válidos (si no, null), limitado a 1..3600"
       },
       "warming": {
        "type": "boolean",
        "description": "El BFF o el Gateway están despertando (arranque en frío): es una espera, no un error"
       },
       "correlationId": {
        "type": "string",
        "maxLength": 100
       },
       "fields": {
        "type": "array",
        "maxItems": 100,
        "items": {
         "$ref": "#/components/schemas/FieldError"
        }
       }
      }
     }
    }
   }
  }
 }
};
/** Operación (como `res.locals.operation`) → estado → nombre del esquema de la respuesta. */
export const CONTRACT_RESPONSES: Record<string, Record<string, string>> = {
 "GET /mobile/v1/health": {
  "200": "Health",
  "400": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope"
 },
 "GET /mobile/v1/config": {
  "200": "PublicConfig",
  "400": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope"
 },
 "GET /mobile/v1/airports": {
  "200": "Airports",
  "400": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope"
 },
 "POST /mobile/v1/flights/search": {
  "200": "SearchResponse",
  "400": "ErrorEnvelope",
  "401": "ErrorEnvelope",
  "403": "ErrorEnvelope",
  "404": "ErrorEnvelope",
  "409": "ErrorEnvelope",
  "410": "ErrorEnvelope",
  "413": "ErrorEnvelope",
  "415": "ErrorEnvelope",
  "422": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope",
  "502": "ErrorEnvelope",
  "503": "ErrorEnvelope",
  "504": "ErrorEnvelope"
 },
 "GET /mobile/v1/flights/:flightNumber/status": {
  "200": "FlightStatus",
  "400": "ErrorEnvelope",
  "401": "ErrorEnvelope",
  "403": "ErrorEnvelope",
  "404": "ErrorEnvelope",
  "409": "ErrorEnvelope",
  "410": "ErrorEnvelope",
  "413": "ErrorEnvelope",
  "422": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope",
  "502": "ErrorEnvelope",
  "503": "ErrorEnvelope",
  "504": "ErrorEnvelope"
 },
 "GET /mobile/v1/me": {
  "200": "Me",
  "400": "ErrorEnvelope",
  "401": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope"
 },
 "POST /mobile/v1/passengers/validate": {
  "200": "ValidatePassengersResponse",
  "400": "ErrorEnvelope",
  "401": "ErrorEnvelope",
  "413": "ErrorEnvelope",
  "415": "ErrorEnvelope",
  "429": "ErrorEnvelope",
  "500": "ErrorEnvelope"
 }
};
