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
   "Uuid": {
    "type": "string",
    "pattern": "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
    "description": "UUID"
   },
   "SeatNumber": {
    "type": "string",
    "pattern": "^[0-9]{1,3}[A-Z]$",
    "description": "Número de asiento (fila y letra), por ejemplo 12A"
   },
   "SeatStatus": {
    "type": "string",
    "enum": [
     "AVAILABLE",
     "HELD",
     "BOOKED",
     "TICKETED",
     "CHECKED_IN",
     "BOARDED"
    ],
    "description": "Solo AVAILABLE se puede elegir; HELD es apartado por otro viajero"
   },
   "SeatCharacteristic": {
    "type": "string",
    "enum": [
     "WINDOW",
     "AISLE",
     "EXTRA_LEGROOM",
     "EMERGENCY_EXIT"
    ]
   },
   "Seat": {
    "type": "object",
    "required": [
     "seatNumber",
     "status",
     "characteristics"
    ],
    "additionalProperties": false,
    "properties": {
     "seatNumber": {
      "$ref": "#/components/schemas/SeatNumber"
     },
     "status": {
      "$ref": "#/components/schemas/SeatStatus"
     },
     "characteristics": {
      "type": "array",
      "maxItems": 4,
      "items": {
       "$ref": "#/components/schemas/SeatCharacteristic"
      }
     }
    }
   },
   "SeatRow": {
    "type": "object",
    "required": [
     "rowNumber",
     "seats"
    ],
    "additionalProperties": false,
    "properties": {
     "rowNumber": {
      "type": "integer",
      "minimum": 1,
      "maximum": 200
     },
     "seats": {
      "type": "array",
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/Seat"
      }
     }
    }
   },
   "SeatCabin": {
    "type": "object",
    "required": [
     "cabinClass",
     "rows"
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
     "rows": {
      "type": "array",
      "maxItems": 100,
      "items": {
       "$ref": "#/components/schemas/SeatRow"
      }
     }
    }
   },
   "SeatMap": {
    "type": "object",
    "required": [
     "segmentId",
     "cabins"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "cabins": {
      "type": "array",
      "maxItems": 4,
      "items": {
       "$ref": "#/components/schemas/SeatCabin"
      }
     }
    }
   },
   "SeatMapEntry": {
    "type": "object",
    "required": [
     "segmentId"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "seatMap": {
      "$ref": "#/components/schemas/SeatMap"
     }
    }
   },
   "DegradedPart": {
    "type": "object",
    "required": [
     "part",
     "code",
     "retryable"
    ],
    "additionalProperties": false,
    "properties": {
     "part": {
      "$ref": "#/components/schemas/Identifier"
     },
     "code": {
      "type": "string",
      "maxLength": 64
     },
     "retryable": {
      "type": "boolean"
     }
    }
   },
   "SeatMapsResponse": {
    "type": "object",
    "required": [
     "data",
     "degraded"
    ],
    "additionalProperties": false,
    "properties": {
     "data": {
      "type": "object",
      "required": [
       "seatMaps"
      ],
      "additionalProperties": false,
      "properties": {
       "seatMaps": {
        "type": "array",
        "minItems": 1,
        "maxItems": 6,
        "items": {
         "$ref": "#/components/schemas/SeatMapEntry"
        }
       }
      }
     },
     "degraded": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/DegradedPart"
      }
     }
    }
   },
   "SeatAssignment": {
    "type": "object",
    "required": [
     "segmentId",
     "seatNumber"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "seatNumber": {
      "$ref": "#/components/schemas/SeatNumber"
     }
    }
   },
   "HoldRequest": {
    "type": "object",
    "required": [
     "offerId",
     "selections",
     "passengers"
    ],
    "additionalProperties": false,
    "properties": {
     "offerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "selections": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "items": {
       "type": "object",
       "required": [
        "itineraryId",
        "cabinClass",
        "fareBrand"
       ],
       "additionalProperties": false,
       "properties": {
        "itineraryId": {
         "$ref": "#/components/schemas/Identifier"
        },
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
         "maxLength": 32
        }
       }
      }
     },
     "passengers": {
      "$ref": "#/components/schemas/PassengerCounts"
     },
     "seats": {
      "type": "array",
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/SeatAssignment"
      }
     }
    }
   },
   "HoldResponse": {
    "type": "object",
    "required": [
     "holdId",
     "status",
     "expiresAt",
     "ttlMinutes",
     "lockedPrice"
    ],
    "additionalProperties": false,
    "properties": {
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "status": {
      "type": "string",
      "enum": [
       "HELD"
      ]
     },
     "expiresAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "ttlMinutes": {
      "type": "integer",
      "minimum": 1,
      "maximum": 1440
     },
     "lockedPrice": {
      "$ref": "#/components/schemas/Money"
     }
    }
   },
   "HoldStatusResponse": {
    "type": "object",
    "required": [
     "holdId",
     "status",
     "remainingSeconds",
     "lockedPrice"
    ],
    "additionalProperties": false,
    "properties": {
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "status": {
      "type": "string",
      "enum": [
       "HELD",
       "RELEASED",
       "EXPIRED",
       "CONSUMED"
      ],
      "description": "`CONSUMED` = la compra ya se aplicó"
     },
     "expiresAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "remainingSeconds": {
      "type": "integer",
      "minimum": -86400,
      "maximum": 86400
     },
     "lockedPrice": {
      "$ref": "#/components/schemas/Money"
     }
    }
   },
   "ReleaseHoldResponse": {
    "type": "object",
    "required": [
     "holdId",
     "released"
    ],
    "additionalProperties": false,
    "properties": {
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "released": {
      "type": "boolean",
      "description": "true: la retención quedó liberada (o ya lo estaba)"
     }
    }
   },
   "BookingPassengerInput": {
    "type": "object",
    "required": [
     "passengerId",
     "passengerType",
     "firstName",
     "lastName",
     "documentType",
     "documentNumber",
     "nationality",
     "birthDate",
     "gender",
     "contact"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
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
      "$ref": "#/components/schemas/Identifier"
     },
     "firstName": {
      "type": "string",
      "minLength": 1,
      "maxLength": 60
     },
     "lastName": {
      "type": "string",
      "minLength": 1,
      "maxLength": 60
     },
     "documentType": {
      "type": "string",
      "enum": [
       "PASSPORT",
       "NATIONAL_ID"
      ]
     },
     "documentNumber": {
      "type": "string",
      "pattern": "^[A-Za-z0-9-]{4,20}$"
     },
     "nationality": {
      "type": "string",
      "pattern": "^[A-Z]{2,3}$"
     },
     "documentExpiryDate": {
      "type": "string",
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
     },
     "birthDate": {
      "type": "string",
      "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"
     },
     "gender": {
      "type": "string",
      "enum": [
       "M",
       "F",
       "X"
      ]
     },
     "contact": {
      "type": "object",
      "required": [
       "email",
       "phone"
      ],
      "additionalProperties": false,
      "properties": {
       "email": {
        "type": "string",
        "maxLength": 120,
        "pattern": "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"
       },
       "phone": {
        "type": "string",
        "pattern": "^\\+?[0-9 ()-]{6,20}$"
       }
      }
     },
     "assignedSeats": {
      "type": "array",
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/SeatAssignment"
      }
     }
    }
   },
   "CreateBookingRequest": {
    "type": "object",
    "required": [
     "holdId",
     "passengers"
    ],
    "additionalProperties": false,
    "properties": {
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "passengers": {
      "type": "array",
      "minItems": 1,
      "maxItems": 9,
      "items": {
       "$ref": "#/components/schemas/BookingPassengerInput"
      }
     },
     "paymentScenario": {
      "type": "string",
      "enum": [
       "ok",
       "denied",
       "pending"
      ],
      "description": "Solo si `testPaymentScenarios` (nunca en producción); si no, 400"
     }
    }
   },
   "BookingSegment": {
    "type": "object",
    "required": [
     "segmentId",
     "flightNumber",
     "departure",
     "arrival"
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
     "marketingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     },
     "operatingCarrier": {
      "$ref": "#/components/schemas/CarrierCode"
     }
    }
   },
   "BookingItinerary": {
    "type": "object",
    "required": [
     "segments"
    ],
    "additionalProperties": false,
    "properties": {
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "segments": {
      "type": "array",
      "minItems": 1,
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/BookingSegment"
      }
     }
    }
   },
   "BookingPassenger": {
    "type": "object",
    "required": [
     "passengerId",
     "passengerType",
     "firstName",
     "lastName",
     "documentNumberMasked"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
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
     "firstName": {
      "type": "string",
      "maxLength": 120
     },
     "lastName": {
      "type": "string",
      "maxLength": 120
     },
     "documentNumberMasked": {
      "type": "string",
      "maxLength": 40,
      "description": "Solo los últimos caracteres; el número completo nunca vuelve a la app"
     }
    }
   },
   "BookingSummary": {
    "type": "object",
    "required": [
     "bookingId",
     "pnr",
     "status",
     "grandTotal",
     "createdAt"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "pnr": {
      "type": "string",
      "pattern": "^[A-Za-z0-9]{4,12}$"
     },
     "status": {
      "type": "string",
      "enum": [
       "PENDING",
       "PENDING_PAYMENT",
       "TICKET_ISSUING",
       "CONFIRMED",
       "FAILED",
       "CHANGE_PENDING",
       "CANCELLATION_PENDING",
       "CANCELLED"
      ]
     },
     "grandTotal": {
      "$ref": "#/components/schemas/Money"
     },
     "createdAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "itineraries": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/BookingItinerary"
      }
     },
     "passengers": {
      "type": "array",
      "maxItems": 9,
      "items": {
       "$ref": "#/components/schemas/BookingPassenger"
      }
     }
    }
   },
   "BookingResponse": {
    "type": "object",
    "required": [
     "outcome",
     "booking"
    ],
    "additionalProperties": false,
    "properties": {
     "outcome": {
      "type": "string",
      "enum": [
       "COMPLETED",
       "PENDING"
      ]
     },
     "booking": {
      "$ref": "#/components/schemas/BookingSummary"
     }
    }
   },
   "SignedAmount": {
    "type": "string",
    "pattern": "^-?[0-9]{1,12}(\\.[0-9]{1,4})?$",
    "description": "Importe decimal que puede ser negativo (una diferencia de tarifa a favor del cliente)"
   },
   "Cursor": {
    "type": "string",
    "pattern": "^[A-Za-z0-9._~+/=:-]{1,1024}$",
    "description": "Cursor opaco del Gateway: se devuelve sin tocar"
   },
   "BookingStatus": {
    "type": "string",
    "enum": [
     "PENDING",
     "PENDING_PAYMENT",
     "TICKET_ISSUING",
     "CONFIRMED",
     "FAILED",
     "CHANGE_PENDING",
     "CANCELLATION_PENDING",
     "CANCELLED"
    ]
   },
   "BookingAction": {
    "type": "string",
    "enum": [
     "CANCEL",
     "CHECK_IN",
     "CHANGE_SEATS",
     "ADD_BAGGAGE",
     "CHANGE_DATE",
     "ISSUE_TICKETS"
    ],
    "description": "Acciones que el servidor ofrece hoy (salen de los enlaces de la reserva). La app solo ofrece estas."
   },
   "BookingListItem": {
    "type": "object",
    "required": [
     "bookingId",
     "pnr",
     "status",
     "grandTotal",
     "availableActions"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "pnr": {
      "type": "string",
      "pattern": "^[A-Za-z0-9]{4,12}$"
     },
     "status": {
      "$ref": "#/components/schemas/BookingStatus"
     },
     "origin": {
      "$ref": "#/components/schemas/IataCode"
     },
     "destination": {
      "$ref": "#/components/schemas/IataCode"
     },
     "departureDate": {
      "$ref": "#/components/schemas/CalendarDate"
     },
     "grandTotal": {
      "$ref": "#/components/schemas/Money"
     },
     "availableActions": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/BookingAction"
      }
     }
    }
   },
   "BookingListResponse": {
    "type": "object",
    "required": [
     "items",
     "nextCursor"
    ],
    "additionalProperties": false,
    "properties": {
     "items": {
      "type": "array",
      "maxItems": 60,
      "items": {
       "$ref": "#/components/schemas/BookingListItem"
      }
     },
     "nextCursor": {
      "type": "string",
      "nullable": true,
      "pattern": "^[A-Za-z0-9._~+/=:-]{1,1024}$"
     }
    }
   },
   "BookingDetailItinerary": {
    "type": "object",
    "required": [
     "itineraryId",
     "segments"
    ],
    "additionalProperties": false,
    "properties": {
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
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
      "maxLength": 60
     },
     "segments": {
      "type": "array",
      "minItems": 1,
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/BookingSegment"
      }
     }
    }
   },
   "ExtraBaggage": {
    "type": "object",
    "required": [
     "itineraryId",
     "quantity"
    ],
    "additionalProperties": false,
    "properties": {
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "quantity": {
      "type": "integer",
      "minimum": 0,
      "maximum": 20
     }
    }
   },
   "BookingDetailPassenger": {
    "type": "object",
    "required": [
     "passengerId",
     "passengerType",
     "firstName",
     "lastName",
     "documentNumberMasked",
     "assignedSeats",
     "extraBaggage"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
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
     "firstName": {
      "type": "string",
      "maxLength": 120
     },
     "lastName": {
      "type": "string",
      "maxLength": 120
     },
     "documentNumberMasked": {
      "type": "string",
      "maxLength": 40
     },
     "assignedSeats": {
      "type": "array",
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/SeatAssignment"
      }
     },
     "extraBaggage": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/ExtraBaggage"
      }
     }
    }
   },
   "BookingTicket": {
    "type": "object",
    "required": [
     "ticketId",
     "passengerId",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "ticketId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "eTicketNumber": {
      "type": "string",
      "nullable": true,
      "maxLength": 40
     },
     "status": {
      "type": "string",
      "enum": [
       "PENDING",
       "ISSUING",
       "ISSUED",
       "FAILED",
       "VOIDED",
       "REFUNDED"
      ]
     }
    }
   },
   "BookingDetail": {
    "type": "object",
    "required": [
     "bookingId",
     "pnr",
     "status",
     "grandTotal",
     "createdAt",
     "itineraries",
     "passengers",
     "tickets",
     "availableActions"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "pnr": {
      "type": "string",
      "pattern": "^[A-Za-z0-9]{4,12}$"
     },
     "status": {
      "$ref": "#/components/schemas/BookingStatus"
     },
     "grandTotal": {
      "$ref": "#/components/schemas/Money"
     },
     "createdAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "updatedAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "holdId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "itineraries": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/BookingDetailItinerary"
      }
     },
     "passengers": {
      "type": "array",
      "maxItems": 9,
      "items": {
       "$ref": "#/components/schemas/BookingDetailPassenger"
      }
     },
     "tickets": {
      "type": "array",
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/BookingTicket"
      }
     },
     "availableActions": {
      "type": "array",
      "maxItems": 6,
      "items": {
       "$ref": "#/components/schemas/BookingAction"
      }
     }
    }
   },
   "BoardingPass": {
    "type": "object",
    "required": [
     "passengerId",
     "segmentId",
     "seat",
     "barcode",
     "barcodeType"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "seat": {
      "type": "string",
      "maxLength": 8
     },
     "boardingGroup": {
      "type": "string",
      "nullable": true,
      "maxLength": 8
     },
     "boardingPosition": {
      "type": "string",
      "nullable": true,
      "maxLength": 8
     },
     "gate": {
      "type": "string",
      "nullable": true,
      "maxLength": 8
     },
     "barcode": {
      "type": "string",
      "minLength": 1,
      "maxLength": 2048,
      "description": "Es EXACTAMENTE lo que se codifica en el QR: la app no lo transforma"
     },
     "barcodeType": {
      "type": "string",
      "enum": [
       "AZTEC",
       "PDF417",
       "QR"
      ]
     }
    }
   },
   "BoardingPassesResponse": {
    "type": "object",
    "required": [
     "passes"
    ],
    "additionalProperties": false,
    "properties": {
     "passes": {
      "type": "array",
      "maxItems": 36,
      "items": {
       "$ref": "#/components/schemas/BoardingPass"
      }
     }
    }
   },
   "SegmentFlightStatus": {
    "type": "object",
    "required": [
     "segmentId"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "flightStatus": {
      "$ref": "#/components/schemas/FlightStatus"
     }
    }
   },
   "BookingDetailResponse": {
    "type": "object",
    "required": [
     "data",
     "degraded"
    ],
    "additionalProperties": false,
    "properties": {
     "data": {
      "type": "object",
      "required": [
       "booking",
       "passes",
       "flights"
      ],
      "additionalProperties": false,
      "properties": {
       "booking": {
        "$ref": "#/components/schemas/BookingDetail"
       },
       "passes": {
        "type": "array",
        "nullable": true,
        "maxItems": 36,
        "items": {
         "$ref": "#/components/schemas/BoardingPass"
        },
        "description": "null = no se pudieron cargar (viene en degraded); [] = aún no hay pases"
       },
       "flights": {
        "type": "array",
        "maxItems": 4,
        "items": {
         "$ref": "#/components/schemas/SegmentFlightStatus"
        }
       }
      }
     },
     "degraded": {
      "type": "array",
      "maxItems": 8,
      "items": {
       "$ref": "#/components/schemas/DegradedPart"
      }
     }
    }
   },
   "NextTrip": {
    "type": "object",
    "required": [
     "booking"
    ],
    "additionalProperties": false,
    "properties": {
     "booking": {
      "$ref": "#/components/schemas/BookingListItem"
     },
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
     "flightStatus": {
      "$ref": "#/components/schemas/FlightStatus"
     }
    }
   },
   "HomeResponse": {
    "type": "object",
    "required": [
     "data",
     "degraded"
    ],
    "additionalProperties": false,
    "properties": {
     "data": {
      "type": "object",
      "required": [
       "bookings"
      ],
      "additionalProperties": false,
      "properties": {
       "nextTrip": {
        "$ref": "#/components/schemas/NextTrip"
       },
       "bookings": {
        "type": "array",
        "maxItems": 20,
        "items": {
         "$ref": "#/components/schemas/BookingListItem"
        }
       }
      }
     },
     "degraded": {
      "type": "array",
      "maxItems": 8,
      "items": {
       "$ref": "#/components/schemas/DegradedPart"
      }
     }
    }
   },
   "BaggageOption": {
    "type": "object",
    "required": [
     "passengerId",
     "itineraryId",
     "price",
     "maxAllowed",
     "alreadyPurchased"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "price": {
      "$ref": "#/components/schemas/Money"
     },
     "maxAllowed": {
      "type": "integer",
      "minimum": 0,
      "maximum": 20
     },
     "alreadyPurchased": {
      "type": "integer",
      "minimum": 0,
      "maximum": 20
     }
    }
   },
   "BaggageOptionsResponse": {
    "type": "object",
    "required": [
     "options"
    ],
    "additionalProperties": false,
    "properties": {
     "options": {
      "type": "array",
      "maxItems": 60,
      "items": {
       "$ref": "#/components/schemas/BaggageOption"
      }
     }
    }
   },
   "AddBaggageRequest": {
    "type": "object",
    "required": [
     "passengerId",
     "itineraryId",
     "quantity"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "quantity": {
      "type": "integer",
      "minimum": 1,
      "maximum": 3
     }
    }
   },
   "AddBaggageResponse": {
    "type": "object",
    "required": [
     "outcome",
     "passengerId",
     "itineraryId"
    ],
    "additionalProperties": false,
    "properties": {
     "outcome": {
      "type": "string",
      "enum": [
       "COMPLETED",
       "PENDING"
      ]
     },
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "itineraryId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "totalBaggage": {
      "type": "integer",
      "minimum": 0,
      "maximum": 20
     }
    }
   },
   "SeatChange": {
    "type": "object",
    "required": [
     "passengerId",
     "segmentId",
     "seatNumber"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "seatNumber": {
      "$ref": "#/components/schemas/SeatNumber"
     }
    }
   },
   "ChangeSeatsRequest": {
    "type": "object",
    "required": [
     "seats"
    ],
    "additionalProperties": false,
    "properties": {
     "seats": {
      "type": "array",
      "minItems": 1,
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/SeatChange"
      }
     }
    }
   },
   "ChangedSeat": {
    "type": "object",
    "required": [
     "passengerId",
     "segmentId",
     "seatNumber",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "previousSeatNumber": {
      "type": "string",
      "nullable": true,
      "pattern": "^[0-9]{1,3}[A-Z]$"
     },
     "seatNumber": {
      "$ref": "#/components/schemas/SeatNumber"
     },
     "status": {
      "$ref": "#/components/schemas/SeatStatus"
     }
    }
   },
   "ChangeSeatsResponse": {
    "type": "object",
    "required": [
     "bookingId",
     "seats"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "seats": {
      "type": "array",
      "maxItems": 18,
      "items": {
       "$ref": "#/components/schemas/ChangedSeat"
      }
     }
    }
   },
   "DateChangeQuotesRequest": {
    "type": "object",
    "required": [
     "changes"
    ],
    "additionalProperties": false,
    "properties": {
     "changes": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "items": {
       "type": "object",
       "required": [
        "itineraryId",
        "newDepartureDate"
       ],
       "additionalProperties": false,
       "properties": {
        "itineraryId": {
         "$ref": "#/components/schemas/Identifier"
        },
        "newDepartureDate": {
         "$ref": "#/components/schemas/CalendarDate"
        }
       }
      }
     }
    }
   },
   "PriceDifference": {
    "type": "object",
    "required": [
     "fareDifference",
     "taxDifference",
     "changeFee",
     "totalToPay"
    ],
    "additionalProperties": false,
    "properties": {
     "fareDifference": {
      "$ref": "#/components/schemas/SignedAmount"
     },
     "taxDifference": {
      "$ref": "#/components/schemas/SignedAmount"
     },
     "changeFee": {
      "$ref": "#/components/schemas/SignedAmount"
     },
     "totalToPay": {
      "$ref": "#/components/schemas/SignedAmount"
     }
    }
   },
   "DateChangeOffer": {
    "type": "object",
    "required": [
     "changeOfferId",
     "expiresAt",
     "segments",
     "priceDifference"
    ],
    "additionalProperties": false,
    "properties": {
     "changeOfferId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "expiresAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "segments": {
      "type": "array",
      "minItems": 1,
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/BookingSegment"
      }
     },
     "priceDifference": {
      "$ref": "#/components/schemas/PriceDifference"
     }
    }
   },
   "DateChangeQuotesResponse": {
    "type": "object",
    "required": [
     "offers"
    ],
    "additionalProperties": false,
    "properties": {
     "offers": {
      "type": "array",
      "maxItems": 20,
      "items": {
       "$ref": "#/components/schemas/DateChangeOffer"
      }
     }
    }
   },
   "ConfirmDateChangeRequest": {
    "type": "object",
    "required": [
     "changeOfferId",
     "withPayment"
    ],
    "additionalProperties": false,
    "properties": {
     "changeOfferId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "withPayment": {
      "type": "boolean",
      "description": "true si la cotización que el servidor dio traía un total a pagar mayor que cero (no es un importe: el servidor valida el monto y la referencia del pago simulada la arma el BFF)"
     }
    }
   },
   "CancellationQuote": {
    "type": "object",
    "required": [
     "quoteId",
     "isRefundable",
     "refundAmount",
     "penaltyAmount",
     "currency",
     "expiresAt"
    ],
    "additionalProperties": false,
    "properties": {
     "quoteId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "isRefundable": {
      "type": "boolean"
     },
     "refundAmount": {
      "$ref": "#/components/schemas/Amount"
     },
     "penaltyAmount": {
      "$ref": "#/components/schemas/Amount"
     },
     "currency": {
      "$ref": "#/components/schemas/CurrencyCode"
     },
     "expiresAt": {
      "$ref": "#/components/schemas/Timestamp"
     }
    }
   },
   "CancelBookingRequest": {
    "type": "object",
    "required": [
     "quoteId",
     "reasonCode"
    ],
    "additionalProperties": false,
    "properties": {
     "quoteId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "reasonCode": {
      "type": "string",
      "enum": [
       "CUSTOMER_REQUEST",
       "OTHER"
      ]
     },
     "reason": {
      "type": "string",
      "maxLength": 200
     }
    }
   },
   "CancelRefund": {
    "type": "object",
    "required": [
     "amount",
     "penaltyAmount",
     "currency",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "amount": {
      "$ref": "#/components/schemas/Amount"
     },
     "penaltyAmount": {
      "$ref": "#/components/schemas/Amount"
     },
     "currency": {
      "$ref": "#/components/schemas/CurrencyCode"
     },
     "status": {
      "type": "string",
      "enum": [
       "CALCULATED",
       "SETTLED",
       "NOT_REFUNDABLE"
      ]
     }
    }
   },
   "CancelBookingResponse": {
    "type": "object",
    "required": [
     "bookingId",
     "pnr",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "pnr": {
      "type": "string",
      "pattern": "^[A-Za-z0-9]{4,12}$"
     },
     "status": {
      "type": "string",
      "enum": [
       "CANCELLED",
       "CANCELLATION_PENDING"
      ]
     },
     "cancelledAt": {
      "$ref": "#/components/schemas/Timestamp"
     },
     "refund": {
      "$ref": "#/components/schemas/CancelRefund"
     }
    }
   },
   "CheckInSegment": {
    "type": "object",
    "required": [
     "segmentId",
     "status"
    ],
    "additionalProperties": false,
    "properties": {
     "segmentId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "seat": {
      "type": "string",
      "nullable": true,
      "maxLength": 8
     },
     "status": {
      "type": "string",
      "enum": [
       "CHECKED_IN",
       "NOT_CHECKED_IN",
       "FAILED"
      ]
     }
    }
   },
   "CheckInPassenger": {
    "type": "object",
    "required": [
     "passengerId",
     "status",
     "segments"
    ],
    "additionalProperties": false,
    "properties": {
     "passengerId": {
      "$ref": "#/components/schemas/Identifier"
     },
     "status": {
      "type": "string",
      "enum": [
       "CHECKED_IN",
       "NOT_CHECKED_IN",
       "FAILED"
      ]
     },
     "segments": {
      "type": "array",
      "maxItems": 12,
      "items": {
       "$ref": "#/components/schemas/CheckInSegment"
      }
     }
    }
   },
   "CheckInResult": {
    "type": "object",
    "required": [
     "bookingId",
     "status",
     "passengers"
    ],
    "additionalProperties": false,
    "properties": {
     "bookingId": {
      "$ref": "#/components/schemas/Uuid"
     },
     "status": {
      "type": "string",
      "enum": [
       "NOT_ELIGIBLE",
       "AVAILABLE",
       "IN_PROGRESS",
       "COMPLETED",
       "FAILED"
      ]
     },
     "passengers": {
      "type": "array",
      "maxItems": 9,
      "items": {
       "$ref": "#/components/schemas/CheckInPassenger"
      }
     }
    }
   },
   "CheckInResponse": {
    "type": "object",
    "required": [
     "data",
     "degraded"
    ],
    "additionalProperties": false,
    "properties": {
     "data": {
      "type": "object",
      "required": [
       "checkIn",
       "passes"
      ],
      "additionalProperties": false,
      "properties": {
       "checkIn": {
        "$ref": "#/components/schemas/CheckInResult"
       },
       "passes": {
        "type": "array",
        "nullable": true,
        "maxItems": 36,
        "items": {
         "$ref": "#/components/schemas/BoardingPass"
        },
        "description": "null = el check-in se hizo pero los pases no cargaron (no se repite el check-in)"
       }
      }
     },
     "degraded": {
      "type": "array",
      "maxItems": 8,
      "items": {
       "$ref": "#/components/schemas/DegradedPart"
      }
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
 },
 "GET /mobile/v1/offers/:offerId/seatmaps": {
  "200": "SeatMapsResponse",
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
 "POST /mobile/v1/holds": {
  "200": "HoldResponse",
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
 "GET /mobile/v1/holds/:holdId": {
  "200": "HoldStatusResponse",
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
 "DELETE /mobile/v1/holds/:holdId": {
  "200": "ReleaseHoldResponse",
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
 "GET /mobile/v1/bookings": {
  "200": "BookingListResponse",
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
 "POST /mobile/v1/bookings": {
  "200": "BookingResponse",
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
 "GET /mobile/v1/home": {
  "200": "HomeResponse",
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
 "GET /mobile/v1/bookings/:bookingId": {
  "200": "BookingDetailResponse",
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
 "GET /mobile/v1/bookings/:bookingId/baggage-options": {
  "200": "BaggageOptionsResponse",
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
 "POST /mobile/v1/bookings/:bookingId/baggage": {
  "200": "AddBaggageResponse",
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
 "PUT /mobile/v1/bookings/:bookingId/seats": {
  "200": "ChangeSeatsResponse",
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
 "POST /mobile/v1/bookings/:bookingId/date-change/quotes": {
  "200": "DateChangeQuotesResponse",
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
 "POST /mobile/v1/bookings/:bookingId/date-change": {
  "200": "BookingResponse",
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
 "GET /mobile/v1/bookings/:bookingId/cancellation-quote": {
  "200": "CancellationQuote",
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
 "POST /mobile/v1/bookings/:bookingId/cancel": {
  "200": "CancelBookingResponse",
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
 "POST /mobile/v1/bookings/:bookingId/check-in": {
  "200": "CheckInResponse",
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
 "GET /mobile/v1/bookings/:bookingId/boarding-passes": {
  "200": "BoardingPassesResponse",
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
 }
};
