/** Spring Boot 애플리케이션을 시작합니다. */

package com.housing;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.FilterType;

@SpringBootApplication(excludeName = {
        "org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration"
})
@ComponentScan(excludeFilters = @ComponentScan.Filter(
        type = FilterType.REGEX,
        pattern = {
                "com\\.housing\\.domain\\.(favorite|housingcondition|inquiry|notification|region)\\.controller\\..*",
                "com\\.housing\\.domain\\.favorite\\.service\\.FavoriteService",
                "com\\.housing\\.domain\\.housingcondition\\.service\\.HousingConditionService",
                "com\\.housing\\.domain\\.inquiry\\.service\\.InquiryService",
                "com\\.housing\\.domain\\.notification\\.service\\.NotificationSettingService",
                "com\\.housing\\.domain\\.region\\.service\\.RegionService",
                "com\\.housing\\.domain\\.policy\\.(controller|service)\\.HousingPolicy.*",
                "com\\.housing\\.domain\\.user\\.service\\.UserService"
        }
))
public class YouthHousingApplication {

    public static void main(String[] args) {
        SpringApplication.run(YouthHousingApplication.class, args);
    }
}
