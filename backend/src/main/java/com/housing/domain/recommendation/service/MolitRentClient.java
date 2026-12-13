/** 국토교통부 임대료 외부 서비스를 호출합니다. */
package com.housing.domain.recommendation.service;

import com.housing.domain.recommendation.dto.NeighborhoodRecommendationRequest.BuildingType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.w3c.dom.Element;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/** Reads and normalizes one district and month of reported lease transactions. */
@Component
final class MolitRentClient {
    private static final String BASE_URL = "https://apis.data.go.kr/1613000/";
    private static final DateTimeFormatter DEAL_MONTH = DateTimeFormatter.ofPattern("uuuuMM");
    private static final int PAGE_SIZE = 1000;
    private static final int MAX_PAGES = 25;
    private static final Duration SUCCESS_TTL = Duration.ofMinutes(30);
    private static final Duration FAILURE_TTL = Duration.ofSeconds(30);

    private final HttpClient http;
    private final String serviceKey;
    private final Clock clock;
    private final ConcurrentMap<DistrictMarket, CachedRent> cache = new ConcurrentHashMap<>();

    @Autowired
    MolitRentClient(@Value("${MOLIT_RENT_API_KEY:}") String serviceKey) {
        this(serviceKey, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build(), Clock.systemUTC());
    }

    MolitRentClient(String serviceKey, HttpClient http, Clock clock) {
        this.serviceKey = serviceKey.strip();
        this.http = http;
        this.clock = clock;
    }

    boolean isConfigured() {
        return !serviceKey.isEmpty();
    }

    List<RentTransaction> fetch(BuildingType buildingType, String districtCode, YearMonth month)
            throws IOException, InterruptedException {
        if (!isConfigured()) {
            throw new IOException("MOLIT rent API key is not configured");
        }
        if (!districtCode.matches("[0-9]{5}")) {
            throw new IllegalArgumentException("Expected a five-digit district code");
        }

        // 여러 달을 함께 조회하므로 달마다 따로 캐시합니다.
        DistrictMarket market = new DistrictMarket(buildingType, districtCode, month);
        CachedRent result;
        try {
            result = cache.compute(market, (key, previous) -> {
                if (previous != null && clock.instant().isBefore(previous.expiresAt())) {
                    return previous;
                }
                try {
                    List<RentTransaction> transactions = fetchAllPages(buildingType, districtCode, month);
                    return new CachedRent(month, clock.instant().plus(SUCCESS_TTL), transactions, null);
                } catch (IOException exception) {
                    return new CachedRent(month, clock.instant().plus(FAILURE_TTL), List.of(), exception.getMessage());
                } catch (InterruptedException exception) {
                    throw new CompletionException(exception);
                }
            });
        } catch (CompletionException exception) {
            if (exception.getCause() instanceof InterruptedException interrupted) {
                throw interrupted;
            }
            throw exception;
        }
        if (result.failure() != null) {
            throw new IOException(result.failure());
        }
        return result.transactions();
    }

    private List<RentTransaction> fetchAllPages(BuildingType buildingType, String districtCode, YearMonth month)
            throws IOException, InterruptedException {
        List<RentTransaction> transactions = new ArrayList<>();
        int recordsRead = 0;
        for (int pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
            RentPage page = fetchPage(buildingType, districtCode, month, pageNo);
            recordsRead += page.itemCount();
            transactions.addAll(page.transactions());
            if (recordsRead >= page.totalCount()) {
                return List.copyOf(transactions);
            }
            if (page.itemCount() == 0) {
                break;
            }
        }
        throw new IOException("Incomplete MOLIT rent response");
    }

    private RentPage fetchPage(BuildingType buildingType, String districtCode, YearMonth month, int page)
            throws IOException, InterruptedException {
        String service = switch (buildingType) {
            case APARTMENT -> "RTMSDataSvcAptRent";
            case ROW_OR_MULTI_UNIT -> "RTMSDataSvcRHRent";
            case OFFICETEL -> "RTMSDataSvcOffiRent";
            case DETACHED_OR_MULTI_HOUSEHOLD -> "RTMSDataSvcSHRent";
        };
        String encodedKey = URLEncoder.encode(serviceKey, StandardCharsets.UTF_8);
        URI uri = URI.create(BASE_URL + service + "/get" + service + "?serviceKey=" + encodedKey
                + "&LAWD_CD=" + districtCode + "&DEAL_YMD=" + month.format(DEAL_MONTH)
                + "&pageNo=" + page + "&numOfRows=" + PAGE_SIZE);
        HttpRequest request = HttpRequest.newBuilder(uri).header("Accept", "application/xml")
                .timeout(Duration.ofSeconds(5)).GET().build();

        HttpResponse<byte[]> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
        } catch (IOException exception) {
            throw new IOException("MOLIT rent request failed");
        }
        if (response.statusCode() != 200) {
            throw new IOException("MOLIT rent API returned HTTP " + response.statusCode());
        }
        return parsePage(response.body());
    }

    static RentPage parsePage(byte[] xml) throws IOException {
        Element root;
        try {
            var factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var parser = factory.newDocumentBuilder();
            parser.setErrorHandler(new DefaultHandler());
            root = parser.parse(new ByteArrayInputStream(xml)).getDocumentElement();
        } catch (ParserConfigurationException | SAXException | IOException exception) {
            throw new IOException("Invalid MOLIT rent XML response");
        }

        String result = text(root, "resultCode");
        if ("03".equals(result) || "003".equals(result)) {
            return new RentPage(0, 0, List.of());
        }
        if (!"000".equals(result) && !"00".equals(result)) {
            throw new IOException("MOLIT rent API rejected the request");
        }
        int totalCount;
        try {
            totalCount = Integer.parseInt(text(root, "totalCount"));
            if (totalCount < 0) {
                throw new NumberFormatException();
            }
        } catch (NumberFormatException exception) {
            throw new IOException("Missing or invalid MOLIT rent total count");
        }
        var items = root.getElementsByTagName("item");
        List<RentTransaction> transactions = new ArrayList<>();
        for (int i = 0; i < items.getLength(); i++) {
            Element item = (Element) items.item(i);
            String neighborhood = text(item, "umdNm");
            Long deposit = toWon(text(item, "deposit"));
            Long monthlyRent = toWon(text(item, "monthlyRent"));
            if (!neighborhood.isEmpty() && deposit != null && monthlyRent != null) {
                transactions.add(new RentTransaction(neighborhood, deposit, monthlyRent));
            }
        }
        return new RentPage(totalCount, items.getLength(), List.copyOf(transactions));
    }

    private static String text(Element element, String name) {
        var node = element.getElementsByTagName(name).item(0);
        return node == null ? "" : node.getTextContent().strip();
    }

    private static Long toWon(String manwon) {
        try {
            long amount = Long.parseLong(manwon.replace(",", ""));
            return amount < 0 ? null : Math.multiplyExact(amount, 10_000L);
        } catch (NumberFormatException | ArithmeticException exception) {
            return null;
        }
    }

    // Keep only the latest requested month for each district and building type.
    private record DistrictMarket(BuildingType buildingType, String districtCode, YearMonth month) {
    }

    private record CachedRent(YearMonth month, Instant expiresAt, List<RentTransaction> transactions, String failure) {
    }

    record RentPage(int totalCount, int itemCount, List<RentTransaction> transactions) {
    }

    record RentTransaction(String neighborhood, long depositWon, long monthlyRentWon) {
    }
}
