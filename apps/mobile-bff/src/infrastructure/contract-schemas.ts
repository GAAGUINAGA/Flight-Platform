// GENERADO por scripts/gen-contract-schemas.cjs desde contracts/mobile/mobile-bff-openapi.yaml. No editar a mano: una prueba exige que coincida con el contrato.
export const CONTRACT_SCHEMAS: { components: { schemas: Record<string, unknown> } } = {
 "components": {
  "schemas": {
   "Health": {
    "type": "object",
    "required": [
     "bff"
    ],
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
    "properties": {
     "minAppVersion": {
      "type": "string"
     },
     "envName": {
      "type": "string"
     },
     "checkIn": {
      "type": "object",
      "required": [
       "openHours",
       "closeMinutes"
      ],
      "properties": {
       "openHours": {
        "type": "integer"
       },
       "closeMinutes": {
        "type": "integer"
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
    "properties": {
     "userId": {
      "type": "string"
     },
     "emailVerified": {
      "type": "boolean"
     },
     "name": {
      "type": "string",
      "nullable": true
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
    "properties": {
     "iata": {
      "type": "string",
      "pattern": "^[A-Z]{3}$"
     },
     "city": {
      "type": "string"
     },
     "name": {
      "type": "string"
     },
     "country": {
      "type": "string"
     },
     "zone": {
      "type": "string",
      "description": "Zona horaria IANA del aeropuerto (America/Guayaquil, Pacific/Galapagos…)"
     }
    }
   },
   "Airports": {
    "type": "object",
    "required": [
     "airports"
    ],
    "properties": {
     "airports": {
      "type": "array",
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
         "type": "string",
         "pattern": "^[A-Z]{3}$"
        },
        "destination": {
         "type": "string",
         "pattern": "^[A-Z]{3}$"
        },
        "departureDate": {
         "type": "string",
         "format": "date"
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
      "type": "string",
      "minLength": 1
     },
     "total": {
      "type": "string",
      "minLength": 1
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
      "type": "string",
      "minLength": 1
     },
     "airline": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
       "code": {
        "type": "string"
       },
       "name": {
        "type": "string"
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
      "type": "string",
      "minLength": 1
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
      "type": "string",
      "minLength": 1
     },
     "flightNumber": {
      "type": "string",
      "minLength": 1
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
      "type": "string",
      "minLength": 1
     },
     "operatingCarrier": {
      "type": "string",
      "minLength": 1
     },
     "aircraft": {
      "type": "string",
      "nullable": true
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
      "type": "string",
      "pattern": "^[A-Z]{3}$"
     },
     "at": {
      "type": "string",
      "format": "date-time",
      "description": "Con el desfase horario del aeropuerto"
     },
     "terminal": {
      "type": "string",
      "nullable": true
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
      "minLength": 1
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
      "type": "object"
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
      "type": "string",
      "minLength": 1
     },
     "date": {
      "type": "string",
      "format": "date"
     },
     "marketingCarrier": {
      "type": "string",
      "minLength": 1
     },
     "operatingCarrier": {
      "type": "string",
      "minLength": 1
     },
     "aircraft": {
      "type": "string",
      "nullable": true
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
      "type": "string",
      "format": "date-time"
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
      "type": "string",
      "pattern": "^[A-Z]{3}$"
     },
     "terminal": {
      "type": "string",
      "nullable": true
     },
     "gate": {
      "type": "string",
      "nullable": true
     },
     "scheduledAt": {
      "type": "string",
      "format": "date-time"
     },
     "estimatedAt": {
      "type": "string",
      "format": "date-time",
      "nullable": true
     },
     "actualAt": {
      "type": "string",
      "format": "date-time",
      "nullable": true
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
         "type": "string"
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
         "nullable": true
        },
        "firstName": {
         "type": "string"
        },
        "lastName": {
         "type": "string"
        },
        "documentNumber": {
         "type": "string"
        },
        "nationality": {
         "type": "string"
        },
        "documentExpiryDate": {
         "type": "string",
         "nullable": true
        },
        "birthDate": {
         "type": "string"
        },
        "gender": {
         "type": "string"
        },
        "contact": {
         "type": "object",
         "additionalProperties": false,
         "properties": {
          "email": {
           "type": "string"
          },
          "phone": {
           "type": "string"
          }
         }
        },
        "assignedSeats": {
         "type": "array",
         "nullable": true,
         "items": {
          "type": "object"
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
    "properties": {
     "valid": {
      "type": "boolean"
     },
     "fields": {
      "type": "array",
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
      "description": "Nombre original, por ejemplo `passengers.1.contact.email`"
     },
     "passengerIndex": {
      "type": "integer",
      "nullable": true
     },
     "passengerId": {
      "type": "string",
      "nullable": true
     },
     "field": {
      "type": "string"
     },
     "uiField": {
      "type": "string"
     },
     "itemIndex": {
      "type": "integer",
      "nullable": true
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
        "type": "string"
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
        "type": "string"
       },
       "retryable": {
        "type": "boolean"
       },
       "retryAfterSeconds": {
        "type": "integer",
        "nullable": true,
        "minimum": 1,
        "maximum": 3600,
        "description": "Segundos de espera sugeridos; el BFF limita a 1..3600 el Retry-After del Gateway y descarta lo que no es numérico"
       },
       "warming": {
        "type": "boolean",
        "description": "El BFF o el Gateway están despertando (arranque en frío): es una espera, no un error"
       },
       "correlationId": {
        "type": "string"
       },
       "fields": {
        "type": "array",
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
